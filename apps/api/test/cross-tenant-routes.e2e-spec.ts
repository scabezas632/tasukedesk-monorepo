import type request from 'supertest';
import { decodeJwt } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { MONITORING_KEY_HEADER } from '../src/bulletins/infrastructure/http/monitoring-key.header.js';
import { createOpenApiDocument } from '../src/shared/infrastructure/http/openapi/create-openapi-document.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { TenantContext } from '../src/shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../src/shared/kernel/domain-context.js';
import type { SealedSecret } from '../src/shared/kernel/sealed-secret.js';
import { DOMAIN_CONTEXT_FACTORY } from '../src/shared/shared.tokens.js';
import type { ZendeskImportItemRepository } from '../src/ticketing/application/ports/zendesk-import-item.repository.js';
import { ZendeskImportConnection } from '../src/ticketing/domain/zendesk-import-connection.js';
import type { ZendeskImportConnectionRepository } from '../src/ticketing/domain/zendesk-import-connection.repository.js';
import { ZendeskImportRun } from '../src/ticketing/domain/zendesk-import-run.js';
import type { ZendeskImportRunRepository } from '../src/ticketing/domain/zendesk-import-run.repository.js';
import { EMPTY_ZENDESK_IMPORT_MAPPING, ZendeskImportSetup } from '../src/ticketing/domain/zendesk-import-setup.js';
import type { ZendeskImportMapping } from '../src/ticketing/domain/zendesk-import-setup.js';
import type { ZendeskImportSetupRepository } from '../src/ticketing/domain/zendesk-import-setup.repository.js';
import { ZENDESK_IMPORT_CONNECTION_REPOSITORY, ZENDESK_IMPORT_ITEM_REPOSITORY, ZENDESK_IMPORT_RUN_REPOSITORY, ZENDESK_IMPORT_SETUP_REPOSITORY } from '../src/ticketing/ticketing.tokens.js';
import { TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { FILES } from './support/files.js';
import { expectOk } from './support/result.js';
import { QUESTION_ID, twoTenantWorld } from './support/two-tenant-world.js';
import type { WorldLocation } from './support/two-tenant-world.js';
import type { Headers, Tenant } from './support/two-tenant-world.js';
import { VIDEO } from './support/video-bucket.js';

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
/** Who of tenant A sends a probe: the attacker (A's platform admin, with B's product and help desk forged into storage), A's service key, A's customer, or nobody. */
type Caller = 'attacker' | 'service' | 'customer' | 'groupCustomer' | 'anonymous';

interface Probe {
  readonly as: Caller;
  readonly method: Method;
  readonly path: string;
  readonly body?: object;
  /** The answer the API documents for this request. */
  readonly status: number;
  /**
   * The answer shows the attacker's OWN rows of A, whose forged memberships name B's product (its profile, the agents of A with a role there): only then may B's
   * product id appear in it. Every other answer that carries it leaks it.
   */
  readonly echoesForged?: true;
  /** The exact body the answer must be, when its status alone does not prove the isolation (a 200 that reports each id of B as not found). */
  readonly answers?: unknown;
}

const probe = (as: Caller, method: Method, path: string, status: number, body?: object): Probe => ({ as, method, path, status, ...(body !== undefined && { body }) });
/** A probe whose answer lists the attacker's own rows of A (see `echoesForged`). */
const ownRows = (p: Probe): Probe => ({ ...p, echoesForged: true });
/** A probe whose answer must be exactly `body`. */
const answering = (p: Probe, body: unknown): Probe => ({ ...p, answers: body });
/** A bulk action's result for an id that names nothing in A: the same as an id that does not exist anywhere. */
const notFoundIn = (ticketId: string) => ({ ticketId, outcome: 'REFUSED', code: 'TICKET_NOT_FOUND' });
const NOT_FOUND = 404;
const REPORT_CARD = { title: 'A card', measure: 'TICKETS_CREATED', hours: null, groupings: [], filters: [], shape: 'FIGURE' };
const REPORT_DASHBOARD_BODY = {
  name: 'A dashboard',
  periodDays: 30,
  minimumRole: 'SUPERVISOR',
  cards: [{ ...REPORT_CARD, place: { x: 0, y: 0, w: 12, h: 8 } }],
};
/** A personal notice stored in B, forged for the attacker of A (its recipient is A's platform admin): only the tenancy keeps it from A. */
const B_TOMBSTONE_ID = '019a0000-0000-7000-8000-00000000b0c1';
const B_TOMBSTONE_NAME = 'Canary Deleted Rule B';
const B_NOTICE_ID = '019a0000-0000-7000-8000-00000000b0b1';
/** An account notice of B (no ticket, ADR-0102 §3.6) stored with the attacker's agent id as its recipient. */
const B_ACCOUNT_NOTICE_ID = '019a0000-0000-7000-8000-00000000b0b3';
/** An MCP grant of B (ADR-0103 §7) stored with the attacker's agent id: «IAs conectadas» of A must neither list nor revoke it. */
const B_MCP_GRANT_ID = '019a0000-0000-7000-8000-00000000b0b5';
/** A personal access token of B (ADR-0131) stored with the attacker's agent id: A's lists must not show it and A's administrators cannot revoke it. */
const B_PERSONAL_ACCESS_TOKEN_ID = '019a0000-0000-7000-8000-00000000b0b6';
const B_PERSONAL_ACCESS_TOKEN_NAME = 'canary-b-personal-token';
/** A resource of A pointed at something of B in the body: from A's side that id names nothing, so the request is not valid (the problem names the field). */
const UNKNOWN_REFERENCE = 422;
/** A bulletin (ADR-0173 §2) that names this component, for every company or only for this one. */
const hijackedBulletin = (componentId: string, companyId?: string) => ({
  kind: 'INCIDENT', title: 'Hijack', components: [{ componentId, impact: 'DOWN' }], audience: companyId === undefined ? { kind: 'ALL' } : { kind: 'SOME', companyIds: [companyId] }, startedAt: null, stage: 'INVESTIGATING', text: 'Hijack',
});
/** A list of tickets with nothing in it. */
const NO_TICKETS = { items: [], nextCursor: null };
/** What the retention's preview answers in each tenant: its own one detached signature image (see the world), never the other's too. */
const ONE_SIGNATURE_FILE = { count: 1, bytes: FILES.png.length, signatureFiles: { count: 1, bytes: FILES.png.length } };

/**
 * Every operation of the public API (`/v1`, from the app's own OpenAPI document) and how tenant A tries it against tenant B: B's ids in the path or the body, or a list
 * that must not show B. A route missing here, or listed here and gone from the API, fails the coverage test, so a new route is never skipped silently.
 */

/** A well-formed SLA (ADR-0058), so a PUT reaches the use case and its tenant check instead of stopping at validation. */
const SLA_TARGETS = { URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 }, HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 }, NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 }, LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 } };
const LEVEL_TARGETS = { URGENT: { takeMinutes: 30, resolveMinutes: 240 }, HIGH: { takeMinutes: 120, resolveMinutes: 540 }, NORMAL: { takeMinutes: 240, resolveMinutes: 1080 }, LOW: { takeMinutes: 540, resolveMinutes: 2160 } };
const SLA_BODY = { enabled: true, pauseOnHold: false, calendar: { timeZone: 'UTC', weeklySchedule: { MONDAY: [{ start: '09:00', end: '18:00' }] }, holidays: [] }, customerTargets: SLA_TARGETS, defaultLevelTargets: LEVEL_TARGETS, levelTargets: [] };
/** A well-formed SLA policy (ADR-0060), so a write reaches the use case and its tenant check. */
const SLA_POLICY_BODY = { name: 'Hijack', customerTargets: SLA_TARGETS, defaultLevelTargets: LEVEL_TARGETS, levelTargets: [] };

/** A well-formed automation rule (ADR-0085), so a write reaches the use case and its tenant check. */
const AUTOMATION_RULE_BODY = { name: 'Hijack', trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, conditions: { all: [], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }], stopProcessing: false };

/** A well-formed article (ADR-0170 §1), so a write reaches the use case and its tenant check. */
const CAPTIONS_BODY = { cues: [{ start: 0, end: 1000, text: 'Hijack' }] };
const ARTICLE_BODY = { title: 'Hijack', summary: 'Hijack', text: 'Hijack', topicIds: [], language: 'es' };
const COURSE_BODY = { title: 'Hijack', description: 'Hijack', articleIds: [], certificate: false };
const PATH_BODY = { title: 'Hijack', description: 'Hijack', courseIds: [], certificate: false };
const EXAM_BODY = { expectedVersion: 0, enabled: false, passMark: 80, attemptsPerDay: 3, shuffled: true, certificate: false, questions: [] };
const EXAM_ANSWER = { number: 1, attempt: 1, answers: [{ questionId: QUESTION_ID, chosen: ['TRUE'] }] };
const DAY_MS = 24 * 60 * 60 * 1000;
/** The period every row of the worlds is in. */
const AROUND_NOW = `from=${new Date(Date.now() - DAY_MS).toISOString()}&to=${new Date(Date.now() + DAY_MS).toISOString()}`;
/** What a customer of a tenant is given of the only article it publishes (ADR-0170 §2). */
const articleOf = (tenant: Tenant) => ({ id: tenant.articleId, title: `Canary Article ${tenant.label}`, summary: `Canary article summary of ${tenant.label}`, language: 'es' });
/** The same article in its academy, which its customer did not complete, and the course it is in (ADR-0170 §5). */
/** A minute and a half of video and a few words (ADR-0178 §1). */
const academyArticleOf = (tenant: Tenant) => ({ ...articleOf(tenant), minutes: 2, hasVideo: true, completion: null });
/** The same as the home of the academy names it under its topic (ADR-0187). */
const namedOf = ({ articleId, label }: Tenant) => ({ id: articleId, title: `Canary Article ${label}`, language: 'es', hasVideo: true });
const walkOf = (tenant: Tenant) => ({ id: tenant.courseId, language: 'es', title: `Canary Course ${tenant.label}`, description: `Canary course description of ${tenant.label}`, audience: null, image: null, minutes: 2, completedCount: 0, finishedAt: null, exam: { questionCount: 1, passMark: 80, passedAt: null }, givesCertificate: true });
const courseOf = (tenant: Tenant) => ({ ...walkOf(tenant), articleCount: 1 });
/** The look of a certificate where nobody chose one, nor a brand. */
const PLAIN_LOOK = { design: { header: 'band', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' } }, brand: { logo: null, header: '#1e3a8a', headerInk: '#ffffff', accent: '#1e3a8a', ink: '#111827', soft: '#585d68' } };
/** The path that course is in (ADR-0177 §3). */
const pathOf = (tenant: Tenant) => ({ id: tenant.learningPathId, language: 'es', title: `Canary Path ${tenant.label}`, description: `Canary path description of ${tenant.label}`, courseCount: 1, minutes: 2, completedCount: 0, finishedAt: null, givesCertificate: true, courseIds: [tenant.courseId] });
/** That course whole, which is the one its customer goes on with. */
const currentOf = (tenant: Tenant) => ({ ...walkOf(tenant), certificateLook: PLAIN_LOOK, articles: [academyArticleOf(tenant)], sections: [] });
/** The article as the search finds it for `canary`, which its summary says. */
const canary = (rest: string) => [{ text: 'Canary', found: true }, { text: ` ${rest}`, found: false }];
/** What a search says of where that article is: the topic or the alias it is found under, and its step in the course. */
const placeOf = (tenant: Tenant, topic: string) => ({ topic, step: { courseId: tenant.courseId, title: `Canary Course ${tenant.label}`, number: 1 } });
const foundOf = (tenant: Tenant, topic: string) => ({ ...academyArticleOf(tenant), excerpt: canary(`article summary of ${tenant.label}`), moment: null, ...placeOf(tenant, topic) });
const foundCourseOf = (tenant: Tenant) => ({ ...courseOf(tenant), marked: { title: canary(`Course ${tenant.label}`), description: canary(`course description of ${tenant.label}`) } });
/** Only its video says this word (ADR-0187). */
const heardOf = (tenant: Tenant, topic: string) => ({
  ...foundOf(tenant, topic),
  excerpt: [{ text: `Canary article summary of ${tenant.label}`, found: false }],
  moment: { seconds: 0, excerpt: [{ text: 'Canary ', found: false }, { text: 'caption', found: true }, { text: ` of ${tenant.label}`, found: false }] },
});
const NO_INDICATORS = { suggestsArticles: false, totals: { shown: 0, opened: 0, resolved: 0, unresolved: 0, tickets: 0, academy: { opened: 0, resolved: 0, unresolved: 0 } }, items: [] };

const SATISFACTION_SURVEY_PUT = {
  enabled: false,
  delayHours: 24,
  frequencyCapDays: 0,
  scale: 'THUMBS' as const,
  lowRatingReasons: [],
  lowRatingBellEnabled: true,
  template: null,
};

const ROUTES: Record<string, (a: Tenant, b: Tenant) => Probe[]> = {
  // Agents (platform admin; a PRODUCT_ADMIN reads its product's agents).
  'GET /v1/agents': (_, b) => [ownRows(probe('attacker', 'GET', '/v1/agents', 200)), ownRows(probe('attacker', 'GET', `/v1/agents?productId=${b.productId}`, 200))],
  'POST /v1/agents': () => [probe('attacker', 'POST', '/v1/agents', 201, { displayName: 'Alpha Newcomer' })],
  'POST /v1/agents/search': (_, b) => [ownRows(probe('attacker', 'POST', '/v1/agents/search', 200, { q: 'canary' })), ownRows(probe('attacker', 'POST', '/v1/agents/search', 200, { q: 'canary', productId: b.productId }))],
  'GET /v1/agents/{id}': (_, b) => [probe('attacker', 'GET', `/v1/agents/${b.bobId}`, NOT_FOUND)],
  'POST /v1/agents/{id}/deactivation': (_, b) => [probe('attacker', 'POST', `/v1/agents/${b.bobId}/deactivation`, NOT_FOUND)],
  'POST /v1/agents/{id}/reactivation': (_, b) => [probe('attacker', 'POST', `/v1/agents/${b.bobId}/reactivation`, NOT_FOUND)],
  'POST /v1/agents/{id}/identities': (_, b) => [probe('attacker', 'POST', `/v1/agents/${b.bobId}/identities`, NOT_FOUND, { provider: 'google', subject: 'hijack' })],
  'POST /v1/agents/{id}/invitations': (_, b) => [probe('attacker', 'POST', `/v1/agents/${b.bobId}/invitations`, NOT_FOUND, { provider: 'google' })],
  'DELETE /v1/agents/{id}/invitations': (_, b) => [probe('attacker', 'DELETE', `/v1/agents/${b.bobId}/invitations`, NOT_FOUND)],
  'PUT /v1/agents/{id}/privacy-officer': (_, b) => [probe('attacker', 'PUT', `/v1/agents/${b.bobId}/privacy-officer`, NOT_FOUND)],
  'DELETE /v1/agents/{id}/privacy-officer': (_, b) => [probe('attacker', 'DELETE', `/v1/agents/${b.bobId}/privacy-officer`, NOT_FOUND)],
  'PUT /v1/agents/{id}/bulletin-publisher': (_, b) => [probe('attacker', 'PUT', `/v1/agents/${b.bobId}/bulletin-publisher`, NOT_FOUND)],
  'DELETE /v1/agents/{id}/bulletin-publisher': (_, b) => [probe('attacker', 'DELETE', `/v1/agents/${b.bobId}/bulletin-publisher`, NOT_FOUND)],
  'PUT /v1/agents/{id}/platform-admin': (_, b) => [probe('attacker', 'PUT', `/v1/agents/${b.bobId}/platform-admin`, NOT_FOUND)],
  'DELETE /v1/agents/{id}/platform-admin': (_, b) => [probe('attacker', 'DELETE', `/v1/agents/${b.bossId}/platform-admin`, NOT_FOUND)],
  'PUT /v1/agents/{id}/roles/{productId}': (a, b) => [
    probe('attacker', 'PUT', `/v1/agents/${b.bobId}/roles/${b.productId}`, NOT_FOUND, { role: 'PRODUCT_ADMIN' }),
    probe('attacker', 'PUT', `/v1/agents/${a.bobId}/roles/${b.productId}`, UNKNOWN_REFERENCE, { role: 'PRODUCT_ADMIN' }), // an agent of A into B's product
  ],
  'DELETE /v1/agents/{id}/roles/{productId}': (_, b) => [probe('attacker', 'DELETE', `/v1/agents/${b.bobId}/roles/${b.productId}`, NOT_FOUND)],
  // API keys.
  'GET /v1/api-keys': (_, b) => [probe('attacker', 'GET', '/v1/api-keys', 200), probe('attacker', 'GET', `/v1/api-keys?productId=${b.productId}`, 200)],
  'POST /v1/api-keys': (_, b) => [probe('attacker', 'POST', '/v1/api-keys', UNKNOWN_REFERENCE, { productId: b.productId, label: 'Hijack', scopes: ['tickets:read'] })],
  'POST /v1/api-keys/{id}/revocation': (_, b) => [probe('attacker', 'POST', `/v1/api-keys/${b.apiKeyId}/revocation`, NOT_FOUND)],
  // The guardless auth routes: the credential in the body is B's.
  'POST /v1/auth/exchange': () => [], // filled in `beforeAll`: the subject token is signed per request
  'POST /v1/auth/sessions': () => [],
  // A refresh token resolves to the tenant of its session through the directory (ADR-0030 §3): B's is B acting as B (see the block on B's credentials). What A can present
  // is a token no session holds: the generic 401, and a logout of it the 204 that never tells whether a token was alive.
  'POST /v1/auth/sessions/refresh': () => [probe('anonymous', 'POST', '/v1/auth/sessions/refresh', 401, { refreshToken: UNKNOWN_REFRESH_TOKEN })],
  // ADR-0046 §3: a sign-in through an OIDC provider is started in the organization the body names (A's here, which has none of B's providers) and finished in the one of its
  // attempt: a state no attempt holds belongs to nobody.
  'POST /v1/auth/oidc/authorizations': () => [probe('anonymous', 'POST', '/v1/auth/oidc/authorizations', 401, { provider: 'b-sso', redirectUri: 'https://b.desk.example.com/auth/callback' })],
  'POST /v1/auth/oidc/sessions': () => [probe('anonymous', 'POST', '/v1/auth/oidc/sessions', 401, { state: 'a-state-of-b', code: 'a-code-of-b' })],
  // ADR-0103 §2: an MCP authorization in progress names its organization; a reference no transaction holds (anyone's, B's included, is unguessable) is the generic 400.
  'GET /v1/oauth/transactions/{transaction}': () => [probe('anonymous', 'GET', `/v1/oauth/transactions/${UNKNOWN_MCP_TRANSACTION}`, 400)],
  'POST /v1/oauth/transactions/{transaction}/sign-in': () => [probe('anonymous', 'POST', `/v1/oauth/transactions/${UNKNOWN_MCP_TRANSACTION}/sign-in`, 400, { provider: 'b-sso', redirectUri: 'https://b.desk.example.com/auth/callback' })],
  'POST /v1/oauth/transactions/{transaction}/identity': () => [probe('anonymous', 'POST', `/v1/oauth/transactions/${UNKNOWN_MCP_TRANSACTION}/identity`, 400, { state: 'a-state-of-b', code: 'a-code-of-b' })],
  'POST /v1/oauth/transactions/{transaction}/bridge-identity': () => [probe('anonymous', 'POST', `/v1/oauth/transactions/${UNKNOWN_MCP_TRANSACTION}/bridge-identity`, 400, { token: 'a-bridge-token-of-b' })],
  'POST /v1/oauth/transactions/{transaction}/approval': () => [probe('anonymous', 'POST', `/v1/oauth/transactions/${UNKNOWN_MCP_TRANSACTION}/approval`, 400, { csrfToken: 'a-token-of-b' })],
  'POST /v1/oauth/transactions/{transaction}/denial': () => [probe('anonymous', 'POST', `/v1/oauth/transactions/${UNKNOWN_MCP_TRANSACTION}/denial`, 400, { csrfToken: 'a-token-of-b' })],
  'POST /v1/auth/sessions/revocation': () => [probe('anonymous', 'POST', '/v1/auth/sessions/revocation', 204, { refreshToken: UNKNOWN_REFRESH_TOKEN })],
  // Quick replies (ADR-0080): B's reply, ticket and escalation name nothing in A; B's product in a body is a product A does not have.
  'GET /v1/canned-responses': (_, b) => [
    probe('attacker', 'GET', `/v1/canned-responses?ticketId=${b.ticketId}&composer=CUSTOMER_REPLY`, NOT_FOUND),
    probe('attacker', 'GET', `/v1/canned-responses?escalationId=${b.escalationId}&composer=ESCALATION_NOTE`, NOT_FOUND),
  ],
  'GET /v1/canned-responses/managed': (_, b) => [
    probe('attacker', 'GET', `/v1/canned-responses/managed?productId=${b.productId}&scope=PRODUCT&includeArchived=true`, 200),
    probe('attacker', 'GET', `/v1/canned-responses/managed?productId=${b.productId}&scope=TEAM&teamId=${b.helpDeskId}`, UNKNOWN_REFERENCE),
  ],
  'POST /v1/canned-responses': (_, b) => [probe('attacker', 'POST', '/v1/canned-responses', UNKNOWN_REFERENCE, { productId: b.productId, scope: 'PRODUCT', usage: 'ANY', title: 'Hijack', text: 'Hijack' })],
  'PATCH /v1/canned-responses/{id}': (_, b) => [probe('attacker', 'PATCH', `/v1/canned-responses/${b.cannedResponseId}`, NOT_FOUND, { title: 'Hijack' })],
  'DELETE /v1/canned-responses/{id}': (_, b) => [probe('attacker', 'DELETE', `/v1/canned-responses/${b.cannedResponseId}`, NOT_FOUND)],
  'POST /v1/canned-responses/{id}/archive': (_, b) => [probe('attacker', 'POST', `/v1/canned-responses/${b.cannedResponseId}/archive`, NOT_FOUND)],
  'POST /v1/canned-responses/{id}/restore': (_, b) => [probe('attacker', 'POST', `/v1/canned-responses/${b.cannedResponseId}/restore`, NOT_FOUND)],
  'POST /v1/canned-responses/{id}/render': (a, b) => [
    probe('attacker', 'POST', `/v1/canned-responses/${b.cannedResponseId}/render`, NOT_FOUND, { ticketId: b.ticketId, composer: 'CUSTOMER_REPLY' }),
    probe('attacker', 'POST', `/v1/canned-responses/${b.cannedResponseId}/render`, NOT_FOUND, { ticketId: a.ticketId, composer: 'INTERNAL_NOTE' }),
  ],
  'POST /v1/canned-responses/{id}/attachments': (_, b) => [probe('attacker', 'POST', `/v1/canned-responses/${b.cannedResponseId}/attachments`, NOT_FOUND, {})],
  'DELETE /v1/canned-responses/{id}/attachments/{attachmentId}': (a, b) => [
    probe('attacker', 'DELETE', `/v1/canned-responses/${b.cannedResponseId}/attachments/${b.cannedResponseAttachmentId}`, NOT_FOUND),
    probe('attacker', 'DELETE', `/v1/canned-responses/${a.cannedResponseId}/attachments/${b.cannedResponseAttachmentId}`, NOT_FOUND),
  ],
  'GET /v1/canned-responses/{id}/attachments/{attachmentId}': (a, b) => [
    probe('attacker', 'GET', `/v1/canned-responses/${b.cannedResponseId}/attachments/${b.cannedResponseAttachmentId}`, NOT_FOUND),
    probe('attacker', 'GET', `/v1/canned-responses/${a.cannedResponseId}/attachments/${b.cannedResponseAttachmentId}`, NOT_FOUND),
  ],
  // The academy (ADR-0170): B's article names nothing in A, and B's product, which the attacker's forged memberships name, has nothing to show or to write in.
  'GET /v1/knowledge/products': () => [probe('attacker', 'GET', '/v1/knowledge/products', 200)],
  'GET /v1/knowledge/products/{productId}/topics': (_, b) => [answering(probe('attacker', 'GET', `/v1/knowledge/products/${b.productId}/topics`, 200), { items: [] })],
  'GET /v1/knowledge/products/{productId}/settings': (_, b) => [answering(probe('attacker', 'GET', `/v1/knowledge/products/${b.productId}/settings`, 200), { suggestsArticles: false, academyName: null, academyUrl: null, sharesCertificates: false, showsCompanyProgress: false, certificate: { ...PLAIN_LOOK.design, signature: null }, certificateBrand: PLAIN_LOOK.brand, certificateAddress: { url: 'http://localhost:3000', forCustomers: false }, portal: null })], // the attacker's forged role names B's id; B has them on, a name and a page
  'PATCH /v1/knowledge/products/{productId}/settings': (_, b) => [probe('attacker', 'PATCH', `/v1/knowledge/products/${b.productId}/settings`, 403, { suggestsArticles: false, academyName: null, academyUrl: null })],
  // ADR-0176 §1: nor has B's product or group a portal there.
  'GET /v1/knowledge/products/{productId}/portal': (_, b) => [probe('attacker', 'GET', `/v1/knowledge/products/${b.productId}/portal`, NOT_FOUND)],
  'PATCH /v1/knowledge/products/{productId}/portal': (_, b) => [probe('attacker', 'PATCH', `/v1/knowledge/products/${b.productId}/portal`, NOT_FOUND, { accountName: 'Hijack' })],
  'POST /v1/knowledge/products/{productId}/portal/preview': (_, b) => [probe('attacker', 'POST', `/v1/knowledge/products/${b.productId}/portal/preview`, NOT_FOUND, { locale: 'es' })],
  'POST /v1/knowledge/product-groups/{groupId}/portal/preview': (_, b) => [probe('attacker', 'POST', `/v1/knowledge/product-groups/${b.productGroupId}/portal/preview`, NOT_FOUND, { locale: 'es' })],
  'GET /v1/knowledge/product-groups/{groupId}/portal': (_, b) => [probe('attacker', 'GET', `/v1/knowledge/product-groups/${b.productGroupId}/portal`, NOT_FOUND)],
  'PATCH /v1/knowledge/product-groups/{groupId}/portal': (_, b) => [probe('attacker', 'PATCH', `/v1/knowledge/product-groups/${b.productGroupId}/portal`, NOT_FOUND, { accountName: 'Hijack' })],
  'POST /v1/knowledge/products/{productId}/article-links': (_, b) => [answering(probe('attacker', 'POST', `/v1/knowledge/products/${b.productId}/article-links`, 200, { q: '', topicId: null }), { items: [] })],
  // ADR-0170 §4, §10: what B's customer read is neither told, counted nor erased from A, whose attacker's forged role names B's product.
  'GET /v1/knowledge/tickets/{ticketId}/readings': (_, b) => [answering(probe('attacker', 'GET', `/v1/knowledge/tickets/${b.ticketId}/readings`, 200), { items: [] })],
  'GET /v1/knowledge/readers/{contactId}': (_, b) => [answering(probe('attacker', 'GET', `/v1/knowledge/readers/${b.contactId}`, 200), { items: [] })],
  'GET /v1/knowledge/readers/{contactId}/readings': (_, b) => [answering(probe('attacker', 'GET', `/v1/knowledge/readers/${b.contactId}/readings`, 200), { items: [] })],
  'DELETE /v1/knowledge/products/{productId}/readers/{contactId}': (_, b) => [probe('attacker', 'DELETE', `/v1/knowledge/products/${b.productId}/readers/${b.contactId}`, 403)],
  // ADR-0170 §4: B's articles were shown and read, and nothing of it is counted from A.
  'GET /v1/knowledge/products/{productId}/indicators': (_, b) => [answering(probe('attacker', 'GET', `/v1/knowledge/products/${b.productId}/indicators?${AROUND_NOW}`, 200), NO_INDICATORS)],
  'GET /v1/knowledge/products/{productId}/authors': (_, b) => [answering(probe('attacker', 'GET', `/v1/knowledge/products/${b.productId}/authors`, 200), { items: [{ agentId: expect.any(String) as unknown, displayName: 'Canary Boss A' }] })], // A's agents only: the attacker, whose forged role names B's id
  // B's product takes no image from A, and an image of B is none under B's product nor under A's own.
  'POST /v1/knowledge/products/{productId}/images': (_, b) => [probe('attacker', 'POST', `/v1/knowledge/products/${b.productId}/images`, UNKNOWN_REFERENCE)],
  'GET /v1/knowledge/products/{productId}/images/{imageId}': (a, b) => [
    probe('attacker', 'GET', `/v1/knowledge/products/${b.productId}/images/${b.articleImageId}`, NOT_FOUND),
    probe('attacker', 'GET', `/v1/knowledge/products/${a.productId}/images/${b.articleImageId}`, NOT_FOUND),
  ],
  // The same for its videos, the one being sent included: no address of B's is ever given to A.
  'POST /v1/knowledge/products/{productId}/videos': (_, b) => [probe('attacker', 'POST', `/v1/knowledge/products/${b.productId}/videos`, UNKNOWN_REFERENCE, VIDEO)],
  'GET /v1/knowledge/products/{productId}/videos/{videoId}': (a, b) => [
    probe('attacker', 'GET', `/v1/knowledge/products/${b.productId}/videos/${b.articleVideoId}`, NOT_FOUND),
    probe('attacker', 'GET', `/v1/knowledge/products/${a.productId}/videos/${b.articleVideoId}`, NOT_FOUND),
  ],
  'POST /v1/knowledge/products/{productId}/videos/{videoId}/uploads': (a, b) => [
    probe('attacker', 'POST', `/v1/knowledge/products/${b.productId}/videos/${b.sendingVideoId}/uploads`, NOT_FOUND, { quality: '480p' }),
    probe('attacker', 'POST', `/v1/knowledge/products/${a.productId}/videos/${b.sendingVideoId}/uploads`, NOT_FOUND, { quality: '480p' }),
  ],
  'POST /v1/knowledge/products/{productId}/videos/{videoId}/completion': (a, b) => [
    probe('attacker', 'POST', `/v1/knowledge/products/${b.productId}/videos/${b.sendingVideoId}/completion`, NOT_FOUND),
    probe('attacker', 'POST', `/v1/knowledge/products/${a.productId}/videos/${b.sendingVideoId}/completion`, NOT_FOUND),
  ],
  // B's are being written: A reads none, as of a video that is not there, and has none to discard.
  'GET /v1/knowledge/products/{productId}/videos/{videoId}/caption-generation': (a, b) => [
    { ...probe('attacker', 'GET', `/v1/knowledge/products/${b.productId}/videos/${b.articleVideoId}/caption-generation`, 200), answers: { generation: null } },
    { ...probe('attacker', 'GET', `/v1/knowledge/products/${a.productId}/videos/${b.articleVideoId}/caption-generation`, 200), answers: { generation: null } },
  ],
  'POST /v1/knowledge/products/{productId}/videos/{videoId}/caption-generation': (a, b) => [
    probe('attacker', 'POST', `/v1/knowledge/products/${b.productId}/videos/${b.articleVideoId}/caption-generation`, NOT_FOUND, { language: 'es' }),
    probe('attacker', 'POST', `/v1/knowledge/products/${a.productId}/videos/${b.articleVideoId}/caption-generation`, NOT_FOUND, { language: 'es' }),
  ],
  'DELETE /v1/knowledge/products/{productId}/videos/{videoId}/caption-generation': (a, b) => [
    probe('attacker', 'DELETE', `/v1/knowledge/products/${b.productId}/videos/${b.articleVideoId}/caption-generation`, NOTHING_TO_REMOVE),
    probe('attacker', 'DELETE', `/v1/knowledge/products/${a.productId}/videos/${b.articleVideoId}/caption-generation`, NOTHING_TO_REMOVE),
  ],
  'POST /v1/knowledge/products/{productId}/videos/{videoId}/captions': (a, b) => [
    probe('attacker', 'POST', `/v1/knowledge/products/${b.productId}/videos/${b.articleVideoId}/captions`, NOT_FOUND, CAPTIONS_BODY),
    probe('attacker', 'POST', `/v1/knowledge/products/${a.productId}/videos/${b.articleVideoId}/captions`, NOT_FOUND, CAPTIONS_BODY),
  ],
  'GET /v1/knowledge/products/{productId}/videos/{videoId}/captions/{captionsId}': (a, b) => [
    probe('attacker', 'GET', `/v1/knowledge/products/${b.productId}/videos/${b.articleVideoId}/captions/${b.articleCaptionsId}`, NOT_FOUND),
    probe('attacker', 'GET', `/v1/knowledge/products/${a.productId}/videos/${b.articleVideoId}/captions/${b.articleCaptionsId}`, NOT_FOUND),
  ],
  'GET /v1/knowledge/articles': (_, b) => [answering(probe('attacker', 'GET', `/v1/knowledge/articles?productId=${b.productId}`, 200), { items: [] })],
  'POST /v1/knowledge/articles': (_, b) => [probe('attacker', 'POST', '/v1/knowledge/articles', UNKNOWN_REFERENCE, { ...ARTICLE_BODY, productId: b.productId })],
  'GET /v1/knowledge/articles/{id}': (_, b) => [probe('attacker', 'GET', `/v1/knowledge/articles/${b.articleId}`, NOT_FOUND)],
  'PUT /v1/knowledge/articles/{id}/draft': (_, b) => [probe('attacker', 'PUT', `/v1/knowledge/articles/${b.articleId}/draft`, NOT_FOUND, { ...ARTICLE_BODY, expectedVersion: 1 })],
  'POST /v1/knowledge/articles/{id}/discard-draft': (_, b) => [probe('attacker', 'POST', `/v1/knowledge/articles/${b.articleId}/discard-draft`, NOT_FOUND, { expectedVersion: 1 })],
  'POST /v1/knowledge/articles/{id}/publish': (_, b) => [probe('attacker', 'POST', `/v1/knowledge/articles/${b.articleId}/publish`, NOT_FOUND, { expectedVersion: 1 })],
  'POST /v1/knowledge/articles/{id}/archive': (_, b) => [probe('attacker', 'POST', `/v1/knowledge/articles/${b.articleId}/archive`, NOT_FOUND, { expectedVersion: 1 })],
  'POST /v1/knowledge/articles/{id}/restore': (_, b) => [probe('attacker', 'POST', `/v1/knowledge/articles/${b.articleId}/restore`, NOT_FOUND, { expectedVersion: 1 })],
  'POST /v1/knowledge/articles/{id}/renew': (_, b) => [probe('attacker', 'POST', `/v1/knowledge/articles/${b.articleId}/renew`, NOT_FOUND, { expectedVersion: 1 })],
  'PUT /v1/knowledge/articles/{id}/review': (_, b) => [probe('attacker', 'PUT', `/v1/knowledge/articles/${b.articleId}/review`, NOT_FOUND, { expectedVersion: 1, ownerId: b.bobId, reviewOn: null })],
  'PUT /v1/knowledge/articles/{id}/translations/{language}/draft': (_, b) => [probe('attacker', 'PUT', `/v1/knowledge/articles/${b.articleId}/translations/en/draft`, NOT_FOUND, { title: 'Taken', summary: '', text: '', expectedVersion: 1 })],
  'POST /v1/knowledge/articles/{id}/translations/{language}/discard-draft': (_, b) => [probe('attacker', 'POST', `/v1/knowledge/articles/${b.articleId}/translations/en/discard-draft`, NOT_FOUND, { expectedVersion: 1 })],
  'POST /v1/knowledge/articles/{id}/translations/{language}/publish': (_, b) => [probe('attacker', 'POST', `/v1/knowledge/articles/${b.articleId}/translations/en/publish`, NOT_FOUND, { expectedVersion: 1, original: 1 })],
  'POST /v1/knowledge/articles/{id}/translations/{language}/confirm': (_, b) => [probe('attacker', 'POST', `/v1/knowledge/articles/${b.articleId}/translations/en/confirm`, NOT_FOUND, { expectedVersion: 1, original: 1 })],
  'POST /v1/knowledge/articles/{id}/translations/{language}/withdraw': (_, b) => [probe('attacker', 'POST', `/v1/knowledge/articles/${b.articleId}/translations/en/withdraw`, NOT_FOUND, { expectedVersion: 1 })],
  'GET /v1/knowledge/articles/{id}/versions': (_, b) => [probe('attacker', 'GET', `/v1/knowledge/articles/${b.articleId}/versions`, NOT_FOUND)],
  'GET /v1/knowledge/articles/{id}/versions/{number}': (_, b) => [probe('attacker', 'GET', `/v1/knowledge/articles/${b.articleId}/versions/1`, NOT_FOUND)],
  'PUT /v1/knowledge/articles/{id}/editing': (_, b) => [probe('attacker', 'PUT', `/v1/knowledge/articles/${b.articleId}/editing`, NOT_FOUND)],
  'DELETE /v1/knowledge/articles/{id}/editing': (_, b) => [probe('attacker', 'DELETE', `/v1/knowledge/articles/${b.articleId}/editing`, NOT_FOUND)],
  'GET /v1/knowledge/articles/{id}/completions': (_, b) => [probe('attacker', 'GET', `/v1/knowledge/articles/${b.articleId}/completions`, NOT_FOUND)],
  // ADR-0170 §5: B's course, which B's customer finished.
  'GET /v1/knowledge/courses': (_, b) => [answering(probe('attacker', 'GET', `/v1/knowledge/courses?productId=${b.productId}`, 200), { items: [] })],
  'POST /v1/knowledge/courses': (a, b) => [
    probe('attacker', 'POST', '/v1/knowledge/courses', UNKNOWN_REFERENCE, { ...COURSE_BODY, productId: b.productId }),
    probe('attacker', 'POST', '/v1/knowledge/courses', UNKNOWN_REFERENCE, { ...COURSE_BODY, productId: a.productId, articleIds: [b.articleId] }),
  ],
  'GET /v1/knowledge/courses/{id}': (_, b) => [probe('attacker', 'GET', `/v1/knowledge/courses/${b.courseId}`, NOT_FOUND)],
  'PUT /v1/knowledge/courses/{id}': (_, b) => [probe('attacker', 'PUT', `/v1/knowledge/courses/${b.courseId}`, NOT_FOUND, { ...COURSE_BODY, expectedVersion: 2 })],
  'POST /v1/knowledge/courses/{id}/publish': (_, b) => [probe('attacker', 'POST', `/v1/knowledge/courses/${b.courseId}/publish`, NOT_FOUND, { expectedVersion: 2 })],
  'POST /v1/knowledge/courses/{id}/archive': (_, b) => [probe('attacker', 'POST', `/v1/knowledge/courses/${b.courseId}/archive`, NOT_FOUND, { expectedVersion: 2 })],
  'POST /v1/knowledge/courses/{id}/restore': (_, b) => [probe('attacker', 'POST', `/v1/knowledge/courses/${b.courseId}/restore`, NOT_FOUND, { expectedVersion: 2 })],
  'GET /v1/knowledge/courses/{id}/completions': (_, b) => [probe('attacker', 'GET', `/v1/knowledge/courses/${b.courseId}/completions`, NOT_FOUND)],
  // ADR-0177 §3: B's path of courses.
  'GET /v1/knowledge/learning-paths': (_, b) => [answering(probe('attacker', 'GET', `/v1/knowledge/learning-paths?productId=${b.productId}`, 200), { items: [] })],
  'POST /v1/knowledge/learning-paths': (a, b) => [
    probe('attacker', 'POST', '/v1/knowledge/learning-paths', UNKNOWN_REFERENCE, { ...PATH_BODY, productId: b.productId }),
    probe('attacker', 'POST', '/v1/knowledge/learning-paths', UNKNOWN_REFERENCE, { ...PATH_BODY, productId: a.productId, courseIds: [b.courseId] }),
  ],
  'GET /v1/knowledge/learning-paths/{id}': (_, b) => [probe('attacker', 'GET', `/v1/knowledge/learning-paths/${b.learningPathId}`, NOT_FOUND)],
  'PUT /v1/knowledge/learning-paths/{id}': (_, b) => [probe('attacker', 'PUT', `/v1/knowledge/learning-paths/${b.learningPathId}`, NOT_FOUND, { ...PATH_BODY, expectedVersion: 2 })],
  'POST /v1/knowledge/learning-paths/{id}/publish': (_, b) => [probe('attacker', 'POST', `/v1/knowledge/learning-paths/${b.learningPathId}/publish`, NOT_FOUND, { expectedVersion: 2 })],
  'POST /v1/knowledge/learning-paths/{id}/archive': (_, b) => [probe('attacker', 'POST', `/v1/knowledge/learning-paths/${b.learningPathId}/archive`, NOT_FOUND, { expectedVersion: 2 })],
  'POST /v1/knowledge/learning-paths/{id}/restore': (_, b) => [probe('attacker', 'POST', `/v1/knowledge/learning-paths/${b.learningPathId}/restore`, NOT_FOUND, { expectedVersion: 2 })],
  'GET /v1/knowledge/learning-paths/{id}/completions': (_, b) => [probe('attacker', 'GET', `/v1/knowledge/learning-paths/${b.learningPathId}/completions`, NOT_FOUND)],
  // ADR-0170 §6: the exam of B's course, which B's customer passed, and that of its article, which nobody wrote.
  'GET /v1/knowledge/exams/{kind}/{id}': (_, b) => [
    probe('attacker', 'GET', `/v1/knowledge/exams/course/${b.courseId}`, NOT_FOUND),
    probe('attacker', 'GET', `/v1/knowledge/exams/article/${b.articleId}`, NOT_FOUND),
  ],
  'PUT /v1/knowledge/exams/{kind}/{id}': (a, b) => [
    probe('attacker', 'PUT', `/v1/knowledge/exams/course/${b.courseId}`, NOT_FOUND, { ...EXAM_BODY, expectedVersion: 1 }),
    probe('attacker', 'PUT', `/v1/knowledge/exams/article/${b.articleId}`, NOT_FOUND, EXAM_BODY),
    // B's article is no place to review a question of A's course, once its customers are asked.
    probe('attacker', 'PUT', `/v1/knowledge/exams/course/${a.courseId}`, UNKNOWN_REFERENCE, {
      ...EXAM_BODY, enabled: true, expectedVersion: 1, questions: [{ id: QUESTION_ID, kind: 'TRUE_FALSE', text: 'Hijack', options: [], answer: true, reviewArticleId: b.articleId }],
    }),
  ],
  'GET /v1/knowledge/exams/{kind}/{id}/passes': (_, b) => [probe('attacker', 'GET', `/v1/knowledge/exams/course/${b.courseId}/passes`, NOT_FOUND)],
  // ADR-0170 §7: the certificate that B's customer was issued.
  'POST /v1/knowledge/certificates/{id}/annulment': () => [probe('attacker', 'POST', `/v1/knowledge/certificates/${B_CERTIFICATE}/annulment`, NOT_FOUND, { reason: 'Hijack' })],
  'PUT /v1/agents/{id}/knowledge-roles/{productId}': (a, b) => [
    probe('attacker', 'PUT', `/v1/agents/${b.bobId}/knowledge-roles/${b.productId}`, NOT_FOUND, { role: 'EDITOR' }),
    probe('attacker', 'PUT', `/v1/agents/${a.bobId}/knowledge-roles/${b.productId}`, UNKNOWN_REFERENCE, { role: 'EDITOR' }), // an agent of A into B's product
  ],
  'DELETE /v1/agents/{id}/knowledge-roles/{productId}': (_, b) => [probe('attacker', 'DELETE', `/v1/agents/${b.bobId}/knowledge-roles/${b.productId}`, NOT_FOUND)],
  'GET /v1/canned-responses/{id}/history': (_, b) => [probe('attacker', 'GET', `/v1/canned-responses/${b.cannedResponseId}/history`, NOT_FOUND)],
  // The Zendesk import (ADR-0079), the organization administrator's: B is connected, mapped and running (see storeZendeskImport); A has no connection and a
  // finished setup. A reads and writes only its own: B's run is not found, B's connection and active run neither show nor block A, and nothing of B changes.
  'GET /v1/imports/zendesk/connection': () => [probe('attacker', 'GET', '/v1/imports/zendesk/connection', 200)],
  'PUT /v1/imports/zendesk/connection': () => [probe('attacker', 'PUT', '/v1/imports/zendesk/connection', 409, { subdomain: B_ZENDESK.subdomain, email: B_ZENDESK.email, apiToken: 'hijack-token' })],
  'DELETE /v1/imports/zendesk/connection': () => [probe('attacker', 'DELETE', '/v1/imports/zendesk/connection', 204)],
  'POST /v1/imports/zendesk/connection/test': () => [probe('attacker', 'POST', '/v1/imports/zendesk/connection/test', 409)],
  'GET /v1/imports/zendesk/catalog': () => [probe('attacker', 'GET', '/v1/imports/zendesk/catalog', 409)],
  'GET /v1/imports/zendesk/setup': () => [probe('attacker', 'GET', '/v1/imports/zendesk/setup', 200)],
  'PUT /v1/imports/zendesk/setup': (_, b) => [probe('attacker', 'PUT', '/v1/imports/zendesk/setup', 409, { mapping: zendeskMappingOf(b) })],
  'POST /v1/imports/zendesk/setup/import': (_, b) => [probe('attacker', 'POST', '/v1/imports/zendesk/setup/import', 409, zendeskMappingOf(b))],
  'GET /v1/imports/zendesk/setup/export': () => [probe('attacker', 'GET', '/v1/imports/zendesk/setup/export', 409)],
  'GET /v1/imports/zendesk/targets': () => [probe('attacker', 'GET', '/v1/imports/zendesk/targets', 200)],
  'POST /v1/imports/zendesk/runs': () => [probe('attacker', 'POST', '/v1/imports/zendesk/runs', 409, { dryRun: true })],
  'GET /v1/imports/zendesk/runs': () => [probe('attacker', 'GET', '/v1/imports/zendesk/runs', 200)],
  'GET /v1/imports/zendesk/runs/current': () => [probe('attacker', 'GET', '/v1/imports/zendesk/runs/current', 200)],
  'GET /v1/imports/zendesk/runs/{id}': () => [probe('attacker', 'GET', `/v1/imports/zendesk/runs/${zendeskOfB.runId}`, NOT_FOUND)],
  'POST /v1/imports/zendesk/runs/{id}/cancel': () => [probe('attacker', 'POST', `/v1/imports/zendesk/runs/${zendeskOfB.runId}/cancel`, NOT_FOUND)],
  'GET /v1/imports/zendesk/runs/{id}/items': () => [probe('attacker', 'GET', `/v1/imports/zendesk/runs/${zendeskOfB.runId}/items`, NOT_FOUND)],
  'GET /v1/imports/zendesk/runs/{id}/report': () => [
    probe('attacker', 'GET', `/v1/imports/zendesk/runs/${zendeskOfB.runId}/report`, NOT_FOUND),
    probe('attacker', 'GET', `/v1/imports/zendesk/runs/${zendeskOfB.runId}/report?format=csv`, NOT_FOUND),
  ],
  'POST /v1/imports/zendesk/finish': () => [probe('attacker', 'POST', '/v1/imports/zendesk/finish', 204)],
  // Companies.
  'GET /v1/companies': () => [probe('attacker', 'GET', '/v1/companies', 200)],
  'POST /v1/companies': () => [probe('attacker', 'POST', '/v1/companies', 201, { name: 'Alpha Newco' })],
  'GET /v1/companies/{companyId}': (_, b) => [probe('attacker', 'GET', `/v1/companies/${b.companyId}`, NOT_FOUND)],
  'POST /v1/companies/{companyId}/domains': (a, b) => [
    probe('attacker', 'POST', `/v1/companies/${b.companyId}/domains`, NOT_FOUND, { domain: 'hijack.example.com' }),
    probe('attacker', 'POST', `/v1/companies/${a.companyId}/domains`, 204, { domain: 'b-canary.example.com' }), // B's domain: unique per tenant only
  ],
  'DELETE /v1/companies/{companyId}/domains/{domain}': (_, b) => [probe('attacker', 'DELETE', `/v1/companies/${b.companyId}/domains/b-canary.example.com`, NOT_FOUND)],
  'PUT /v1/companies/{companyId}/name': (_, b) => [probe('attacker', 'PUT', `/v1/companies/${b.companyId}/name`, NOT_FOUND, { name: 'Hijacked' })],
  // The suggestions of companies (ADR-0092 §3): a tenant's own read model; a domain that is only B's is no suggestion in A.
  'GET /v1/company-suggestions': () => [probe('attacker', 'GET', '/v1/company-suggestions?includeDismissed=true', 200)],
  'POST /v1/company-suggestions/{domain}/dismiss': () => [probe('attacker', 'POST', '/v1/company-suggestions/b-canary.example.com/dismiss', NOT_FOUND)],
  'POST /v1/company-suggestions/{domain}/restore': () => [probe('attacker', 'POST', '/v1/company-suggestions/b-canary.example.com/restore', NOT_FOUND)],
  // The organization's identity providers (ADR-0046 §11): the tenant admin's, unique per tenant (Q2: B's slug and issuer are free in A).
  // Support mailboxes (ADR-0048): the organization administrator's, or the PRODUCT_ADMIN of the mailbox's product.
  'GET /v1/mailboxes': () => [probe('attacker', 'GET', '/v1/mailboxes', 200)],
  'POST /v1/mailboxes': () => [probe('attacker', 'POST', '/v1/mailboxes', 201, { address: 'canary-copy@mail.example.com', productId: null })],
  'PUT /v1/mailboxes/{id}': (_, b) => [probe('attacker', 'PUT', `/v1/mailboxes/${b.mailboxId}`, NOT_FOUND, { aliases: ['hijack@mail.example.com'], plusAddressing: false })],
  'POST /v1/mailboxes/{id}/connection': (_, b) => [probe('attacker', 'POST', `/v1/mailboxes/${b.mailboxId}/connection`, NOT_FOUND)],
  'DELETE /v1/mailboxes/{id}/connection': (_, b) => [probe('attacker', 'DELETE', `/v1/mailboxes/${b.mailboxId}/connection`, NOT_FOUND)],
  // B's boss has an open attempt whose state is `state-of-b`: presented from A, it is unknown there, and B's attempt is not consumed (B's snapshot is unchanged).
  'POST /v1/mailbox-connections': () => [probe('attacker', 'POST', '/v1/mailbox-connections', 422, { state: 'state-of-b', code: 'code-of-b' })],
  'GET /v1/identity-providers': () => [probe('attacker', 'GET', '/v1/identity-providers', 200)],
  'POST /v1/identity-providers': () => [
    probe('attacker', 'POST', '/v1/identity-providers', 201, { kind: 'BRIDGE', slug: 'canary-b', displayName: 'Alpha copy', issuer: 'https://sso.b.example.com', jwksUri: 'https://sso.b.example.com/jwks', ssoUrl: 'https://sso.b.example.com/sso' }),
  ],
  'PUT /v1/identity-providers/{id}': (_, b) => [
    probe('attacker', 'PUT', `/v1/identity-providers/${b.providerId}`, NOT_FOUND, { displayName: 'Hijack', issuer: 'https://hijack.example.com', jwksUri: 'https://hijack.example.com/jwks', ssoUrl: 'https://hijack.example.com/sso' }),
  ],
  'PUT /v1/identity-providers/{id}/enabled': (_, b) => [probe('attacker', 'PUT', `/v1/identity-providers/${b.providerId}/enabled`, NOT_FOUND)],
  'DELETE /v1/identity-providers/{id}/enabled': (_, b) => [probe('attacker', 'DELETE', `/v1/identity-providers/${b.providerId}/enabled`, NOT_FOUND)],
  'DELETE /v1/identity-providers/{id}': (_, b) => [probe('attacker', 'DELETE', `/v1/identity-providers/${b.providerId}`, NOT_FOUND)],
  // private_key_jwt (ADR-0046 §3): B's provider is out of A's reach. Its public key set is public by design, read in the organization the URL names; B's bridge has none.
  'POST /v1/identity-providers/{id}/client-keys': (_, b) => [probe('attacker', 'POST', `/v1/identity-providers/${b.providerId}/client-keys`, NOT_FOUND)],
  'DELETE /v1/identity-providers/{id}/client-keys/{kid}': (_, b) => [probe('attacker', 'DELETE', `/v1/identity-providers/${b.providerId}/client-keys/any-kid`, NOT_FOUND)],
  'GET /v1/identity-providers/{id}/client-keys/{kid}/certificate': (_, b) => [probe('attacker', 'GET', `/v1/identity-providers/${b.providerId}/client-keys/any-kid/certificate`, NOT_FOUND)],
  'GET /v1/auth/oidc/{tenant}/{provider}/jwks': () => [probe('anonymous', 'GET', '/v1/auth/oidc/tenant-b/canary-b/jwks', NOT_FOUND)],
  // F63: the sign-in options of the organization of the configured mode (A's here) never show B's providers. Naming B by its slug is public by design: its login page.
  'GET /v1/auth/sign-in-options': () => [probe('anonymous', 'GET', '/v1/auth/sign-in-options', 200)],
  // S9: the organization of a panel subdomain, public by design for any ACTIVE one (B's slug names B's own sign-in page); the hidden default organization (A) is never found.
  'GET /v1/tenants/by-slug/{slug}': () => [probe('anonymous', 'GET', '/v1/tenants/by-slug/default', NOT_FOUND)],
  // ADR-0052: whether the default organization (single mode) still waits for its first administrator; it reads only a count of A's own admins.
  'GET /v1/installation/setup': () => [probe('anonymous', 'GET', '/v1/installation/setup', 200)],
  // The installation's own pages (ADR-0052 §5, SP-13d): the tenant admin's, read and written in A only; B's provider is not found from A.
  'GET /v1/installation/status': () => [probe('attacker', 'GET', '/v1/installation/status', 200)],
  // The installation's Gmail client is the installation's, never a tenant's: read by A's admin; this app has no redirect URI for it, so a save is refused before anything.
  'GET /v1/installation/gmail-client': () => [probe('attacker', 'GET', '/v1/installation/gmail-client', 200)],
  'PUT /v1/installation/gmail-client': () => [probe('attacker', 'PUT', '/v1/installation/gmail-client', 409, { clientId: 'hijack', clientSecret: 'hijack' })],
  'GET /v1/installation/first-steps': () => [probe('attacker', 'GET', '/v1/installation/first-steps', 200)],
  // The installation's Slack app (ADR-0054 §3) is the installation's, like the Gmail client: read and removed by A's admin; malformed tokens are refused before Slack is asked.
  'GET /v1/installation/slack': () => [probe('attacker', 'GET', '/v1/installation/slack', 200)],
  'PUT /v1/installation/slack': () => [probe('attacker', 'PUT', '/v1/installation/slack', 422, { botToken: 'hijack', appToken: 'hijack' })],
  'DELETE /v1/installation/slack': () => [probe('attacker', 'DELETE', '/v1/installation/slack', 204)],
  // ADR-0077 §5: the signing secret of the installation's app; a malformed one is refused before anything is read or sealed.
  'PUT /v1/installation/slack/signing-secret': () => [probe('attacker', 'PUT', '/v1/installation/slack/signing-secret', 422, { signingSecret: 'hijack' })],
  // The triage channel is a setting of A only (docs/06).
  'GET /v1/installation/slack/triage-channel': () => [probe('attacker', 'GET', '/v1/installation/slack/triage-channel', 200)],
  'PUT /v1/installation/slack/triage-channel': () => [probe('attacker', 'PUT', '/v1/installation/slack/triage-channel', 200, { channelId: null })],
  // The Slack channels of a product or a team of B are not found from A, whatever role A's forged membership claims; the channel list is A's own (none: no Slack app).
  'GET /v1/slack/channels': () => [probe('attacker', 'GET', '/v1/slack/channels', 200)],
  'GET /v1/products/{productId}/slack-channel': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/slack-channel`, NOT_FOUND)],
  'PUT /v1/products/{productId}/slack-channel': (_, b) => [probe('attacker', 'PUT', `/v1/products/${b.productId}/slack-channel`, NOT_FOUND, { channelId: null })],
  'GET /v1/teams/{teamId}/slack-channel': (_, b) => [probe('attacker', 'GET', `/v1/teams/${b.helpDeskId}/slack-channel`, NOT_FOUND)],
  'PUT /v1/teams/{teamId}/slack-channel': (_, b) => [probe('attacker', 'PUT', `/v1/teams/${b.helpDeskId}/slack-channel`, NOT_FOUND, { channelId: null })],
  // ADR-0070 §8: the message content in integrations is a setting of A only, one document per organization.
  'GET /v1/installation/integration-content': () => [probe('attacker', 'GET', '/v1/installation/integration-content', 200)],
  'PUT /v1/installation/integration-content': () => [probe('attacker', 'PUT', '/v1/installation/integration-content', 200, { contentInIntegrations: false })],
  // ADR-0140 §5: the organization's «Mensajes directos», unique per tenant.
  'GET /v1/installation/slack-direct-messages': () => [probe('attacker', 'GET', '/v1/installation/slack-direct-messages', 200)],
  'PUT /v1/installation/slack-direct-messages': () => [probe('attacker', 'PUT', '/v1/installation/slack-direct-messages', 200, { enabled: false })],
  'GET /v1/installation/attachment-retention': () => [probe('attacker', 'GET', '/v1/installation/attachment-retention', 200)],
  'GET /v1/installation/attachment-retention/preview': () => [answering(probe('attacker', 'GET', '/v1/installation/attachment-retention/preview?days=30&startsFrom=UPLOADED', 200), ONE_SIGNATURE_FILE)],
  'PUT /v1/installation/attachment-retention': () => [probe('attacker', 'PUT', '/v1/installation/attachment-retention', 200, { days: 90, startsFrom: 'TICKET_RESOLVED', confirmedCount: 0 })],
  // ADR-0107 §22: the organization's widget appearance; its save checks every product of A, never one of B.
  'GET /v1/installation/widget-appearance': () => [probe('attacker', 'GET', '/v1/installation/widget-appearance', 200)],
  'GET /v1/installation/brand': () => [probe('attacker', 'GET', '/v1/installation/brand', 200)],
  'GET /v1/installation/public-pages': () => [probe('attacker', 'GET', '/v1/installation/public-pages', 200)],
  'PUT /v1/installation/widget-appearance': () => [probe('attacker', 'PUT', '/v1/installation/widget-appearance', 200, { radius: 12 })],
  'PUT /v1/installation/brand': () => [probe('attacker', 'PUT', '/v1/installation/brand', 200, { radius: 12 })],
  'PUT /v1/installation/public-pages': () => [probe('attacker', 'PUT', '/v1/installation/public-pages', 200, { header: 'name' })],
  // ADR-0107 §21: the organization's logos are A's own: no file is 422 INVALID_WIDGET_LOGO_IMAGE, A has no logo to stream, removing none is a no-op.
  'PUT /v1/installation/widget-appearance/logos/{theme}': () => [probe('attacker', 'PUT', '/v1/installation/widget-appearance/logos/light', 422)],
  'PUT /v1/installation/brand/logos/{theme}': () => [probe('attacker', 'PUT', '/v1/installation/brand/logos/light', 422)],
  'PUT /v1/installation/public-pages/logos/{theme}': () => [probe('attacker', 'PUT', '/v1/installation/public-pages/logos/light', 422)],
  'DELETE /v1/installation/widget-appearance/logos/{theme}': () => [probe('attacker', 'DELETE', '/v1/installation/widget-appearance/logos/light', 200)],
  'DELETE /v1/installation/brand/logos/{theme}': () => [probe('attacker', 'DELETE', '/v1/installation/brand/logos/light', 200)],
  'DELETE /v1/installation/public-pages/logos/{theme}': () => [probe('attacker', 'DELETE', '/v1/installation/public-pages/logos/light', 200)],
  'GET /v1/installation/widget-appearance/logos/{theme}': () => [probe('attacker', 'GET', '/v1/installation/widget-appearance/logos/light', NOT_FOUND)],
  'GET /v1/installation/brand/logos/{theme}': () => [probe('attacker', 'GET', '/v1/installation/brand/logos/light', NOT_FOUND)],
  'GET /v1/installation/public-pages/logos/{theme}': () => [probe('attacker', 'GET', '/v1/installation/public-pages/logos/light', NOT_FOUND)],
  'POST /v1/installation/first-steps/dismissal': () => [probe('attacker', 'POST', '/v1/installation/first-steps/dismissal', 204)],
  'POST /v1/installation/first-steps/just-in-time': (_, b) => [probe('attacker', 'POST', '/v1/installation/first-steps/just-in-time', NOT_FOUND, { providerId: b.providerId })],
  // Health: no tenant data at all.
  'GET /v1/health': () => [probe('anonymous', 'GET', '/v1/health', 200)],
  'GET /v1/health/ready': () => [probe('anonymous', 'GET', '/v1/health/ready', 200)],
  // ADR-0086 §3: the survey page is public; a bad token still answers 200 with a generic invalid page, never another tenant's survey.
  'GET /v1/public/field-requests/{token}': () => [probe('anonymous', 'GET', '/v1/public/field-requests/not-a-valid-token', 200)],
  'POST /v1/public/field-requests/{token}': () => [probe('anonymous', 'POST', '/v1/public/field-requests/not-a-valid-token', 200)],
  // ADR-0170 §7: B's certificate is public, under a code forged to say that it is of A: what is looked for in A is not found.
  'GET /v1/public/certificates/{code}': (a) => [probe('anonymous', 'GET', `/v1/public/certificates/${certificateCodeOf(a.tenantId)}`, NOT_FOUND)],
  // ADR-0173 §8: the status pages are public, each in its organization: the address of B's page is none of A's, and naming B asks only for what B has.
  'GET /v1/public/status': () => [probe('anonymous', 'GET', '/v1/public/status', NOT_FOUND)], // that of a domain, which nobody asked for here
  'GET /v1/public/status/{slug}': () => [probe('anonymous', 'GET', '/v1/public/status/canary-system-b', NOT_FOUND)],
  'GET /v1/public/status/{organization}/{slug}': () => [probe('anonymous', 'GET', '/v1/public/status/tenant-b/canary-system-a', NOT_FOUND)],
  'GET /v1/public/satisfaction-surveys/{token}': () => [probe('anonymous', 'GET', '/v1/public/satisfaction-surveys/not-a-valid-token', 200)],
  'POST /v1/public/satisfaction-surveys/{token}': () => [probe('anonymous', 'POST', '/v1/public/satisfaction-surveys/not-a-valid-token', 200, { rating: 1 })],
  // The caller's own views.
  'GET /v1/me': () => [ownRows(probe('attacker', 'GET', '/v1/me', 200)), probe('customer', 'GET', '/v1/me', 200), probe('groupCustomer', 'GET', '/v1/me', 200)], // ADR-0116 §9: A's group
  // ADR-0102 §8: the agent's own profile acts on the caller's own agent only; B's agents are named by the avatar routes, and are not found from A.
  'GET /v1/me/profile': () => [probe('attacker', 'GET', '/v1/me/profile', 200)],
  'PUT /v1/me/avatar': () => [probe('attacker', 'PUT', '/v1/me/avatar', 422)], // no file: INVALID_AVATAR_IMAGE
  'POST /v1/me/avatar/from-provider': () => [probe('attacker', 'POST', '/v1/me/avatar/from-provider', 422)], // the token names no session: SESSION_UNKNOWN
  'DELETE /v1/me/avatar': () => [probe('attacker', 'DELETE', '/v1/me/avatar', 204)],
  'PATCH /v1/me/preferences': () => [probe('attacker', 'PATCH', '/v1/me/preferences', 200, { theme: 'dark' })],
  'DELETE /v1/me/identities/{provider}': () => [probe('attacker', 'DELETE', '/v1/me/identities/staff', 409)], // the token names no session: CURRENT_SESSION_UNKNOWN
  'POST /v1/me/identities/link': () => [probe('attacker', 'POST', '/v1/me/identities/link', 422, { provider: 'staff', redirectUri: 'https://desk.example.com/cb' })], // B's providers are not A's
  'POST /v1/me/identities/link/callback': () => [probe('attacker', 'POST', '/v1/me/identities/link/callback', 422, { state: 'b-state', code: 'b-code' })],
  'GET /v1/agents/{id}/avatar': (_, b) => [probe('attacker', 'GET', `/v1/agents/${b.bossId}/avatar?size=64&v=1`, NOT_FOUND)],
  'DELETE /v1/agents/{id}/avatar': (_, b) => [probe('attacker', 'DELETE', `/v1/agents/${b.bossId}/avatar`, NOT_FOUND, { reason: 'OTHER' })],
  'GET /v1/me/tickets': () => [probe('customer', 'GET', '/v1/me/tickets', 200), probe('groupCustomer', 'GET', '/v1/me/tickets', 200)], // ADR-0116 §9: A's group lists A's tickets only
  'GET /v1/me/topics': () => [probe('customer', 'GET', '/v1/me/topics', 200)],
  // ADR-0118 §10: the form of A's customer is A's product's; a group's customer is refused (422).
  'GET /v1/me/form': () => [probe('customer', 'GET', '/v1/me/form', 200), probe('groupCustomer', 'GET', '/v1/me/form', 422)],
  // ADR-0173 §4: A's component is seen in the widget of A's group only, so its own customers read A's bulletin there, and nobody of A reads B's.
  'GET /v1/me/bulletins': () => [answering(probe('customer', 'GET', '/v1/me/bulletins', 200), { items: [] }), probe('groupCustomer', 'GET', '/v1/me/bulletins', 200)],
  'PUT /v1/me/bulletins/{bulletinId}/affected': (_, b) => (['customer', 'groupCustomer'] as const).map((who) => probe(who, 'PUT', `/v1/me/bulletins/${b.bulletinId}/affected`, NOT_FOUND)),
  // ADR-0170 §2, §4: a customer goes through, searches, is offered and reads the articles of their own product; B's, which say the same words, are not there, whatever they name.
  'GET /v1/me/academy': (a) => [
    answering(probe('customer', 'GET', '/v1/me/academy', 200), { name: `Canary academy ${a.label}`, courses: [courseOf(a)], current: currentOf(a), learningPaths: [pathOf(a)], sections: [{ id: a.topicId, label: `Canary Topic ${a.label}`, articleCount: 1, first: [namedOf(a)] }], certificateCount: 0, companyProgress: true }),
    answering(probe('groupCustomer', 'GET', '/v1/me/academy', 200), { name: null, courses: [courseOf(a)], current: currentOf(a), learningPaths: [pathOf(a)], sections: [{ id: a.aliasId, label: `Canary Alias ${a.label}`, articleCount: 1, first: [namedOf(a)] }], certificateCount: 0, companyProgress: true }),
  ],
  'GET /v1/me/academy/sections/{id}': (_, b) => [
    probe('customer', 'GET', `/v1/me/academy/sections/${b.topicId}`, NOT_FOUND),
    probe('groupCustomer', 'GET', `/v1/me/academy/sections/${b.aliasId}`, NOT_FOUND),
  ],
  'POST /v1/me/article-search': (a) => [
    answering(probe('customer', 'POST', '/v1/me/article-search', 200, { q: 'canary' }), { items: [foundOf(a, `Canary Topic ${a.label}`)], courses: [foundCourseOf(a)] }),
    answering(probe('customer', 'POST', '/v1/me/article-search', 200, { q: 'caption' }), { items: [heardOf(a, `Canary Topic ${a.label}`)], courses: [] }),
    answering(probe('groupCustomer', 'POST', '/v1/me/article-search', 200, { q: 'canary' }), { items: [foundOf(a, `Canary Alias ${a.label}`)], courses: [foundCourseOf(a)] }),
  ],
  'GET /v1/me/courses/{id}': (_, b) => [
    probe('customer', 'GET', `/v1/me/courses/${b.courseId}`, NOT_FOUND),
    probe('groupCustomer', 'GET', `/v1/me/courses/${b.courseId}`, NOT_FOUND),
  ],
  'GET /v1/me/courses/{id}/images/{imageId}': (_, b) => [
    probe('customer', 'GET', `/v1/me/courses/${b.courseId}/images/${b.articleImageId}`, NOT_FOUND),
    probe('groupCustomer', 'GET', `/v1/me/courses/${b.courseId}/images/${b.articleImageId}`, NOT_FOUND),
  ],
  'GET /v1/me/learning-paths/{id}': (_, b) => [
    probe('customer', 'GET', `/v1/me/learning-paths/${b.learningPathId}`, NOT_FOUND),
    probe('groupCustomer', 'GET', `/v1/me/learning-paths/${b.learningPathId}`, NOT_FOUND),
  ],
  'GET /v1/me/exams/{id}': (_, b) => [
    probe('customer', 'GET', `/v1/me/exams/${b.courseId}`, NOT_FOUND),
    probe('groupCustomer', 'GET', `/v1/me/exams/${b.courseId}`, NOT_FOUND),
  ],
  'POST /v1/me/exams/{id}/attempts': (_, b) => [
    probe('customer', 'POST', `/v1/me/exams/${b.courseId}/attempts`, NOT_FOUND, EXAM_ANSWER),
    probe('groupCustomer', 'POST', `/v1/me/exams/${b.courseId}/attempts`, NOT_FOUND, EXAM_ANSWER),
  ],
  // ADR-0170 §10: both follow the training of their company, whose progress their product shows. B's customer completed and passed B's; nobody of A's company did anything.
  'GET /v1/me/company-progress/people': () => [
    answering(probe('customer', 'GET', '/v1/me/company-progress/people', 200), { total: 0, items: [], nextCursor: null }),
    answering(probe('groupCustomer', 'GET', '/v1/me/company-progress/people', 200), { total: 0, items: [], nextCursor: null }),
  ],
  'GET /v1/me/company-progress/people/{id}': (_, b) => [
    probe('customer', 'GET', `/v1/me/company-progress/people/${b.contactId}`, NOT_FOUND),
    probe('groupCustomer', 'GET', `/v1/me/company-progress/people/${b.contactId}`, NOT_FOUND),
  ],
  'GET /v1/me/company-progress/subjects': () => [
    answering(probe('customer', 'GET', '/v1/me/company-progress/subjects', 200), { items: [] }),
    answering(probe('groupCustomer', 'GET', '/v1/me/company-progress/subjects', 200), { items: [] }),
  ],
  'GET /v1/me/company-progress/subjects/{id}': (_, b) => [
    probe('customer', 'GET', `/v1/me/company-progress/subjects/${b.courseId}`, NOT_FOUND),
    probe('groupCustomer', 'GET', `/v1/me/company-progress/subjects/${b.courseId}`, NOT_FOUND),
  ],
  // ADR-0170 §7: B's customer finished B's course and has its certificate; A's customer finished none.
  'GET /v1/me/certificates': () => [answering(probe('customer', 'GET', '/v1/me/certificates', 200), { items: [] }), answering(probe('groupCustomer', 'GET', '/v1/me/certificates', 200), { items: [] })],
  'PUT /v1/me/certificates/{id}': (_, b) => [
    probe('customer', 'PUT', `/v1/me/certificates/${b.courseId}`, NOT_FOUND),
    probe('groupCustomer', 'PUT', `/v1/me/certificates/${b.courseId}`, NOT_FOUND),
  ],
  'PUT /v1/me/certificates/{id}/name': (_, b) => [
    probe('customer', 'PUT', `/v1/me/certificates/${b.courseId}/name`, NOT_FOUND),
    probe('groupCustomer', 'PUT', `/v1/me/certificates/${b.courseId}/name`, NOT_FOUND),
  ],
  'PUT /v1/me/certificates/{id}/public-link': (_, b) => [
    probe('customer', 'PUT', `/v1/me/certificates/${b.courseId}/public-link`, NOT_FOUND, { shared: true }),
    probe('groupCustomer', 'PUT', `/v1/me/certificates/${b.courseId}/public-link`, NOT_FOUND, { shared: true }),
  ],
  'POST /v1/me/article-suggestions': (a, b) => [
    answering(probe('customer', 'POST', '/v1/me/article-suggestions', 200, { topicId: b.topicId, text: 'canary' }), { items: [articleOf(a)] }),
    answering(probe('groupCustomer', 'POST', '/v1/me/article-suggestions', 200, { topicId: b.topicId, text: 'canary' }), { items: [] }),
  ],
  // Named by A's customer, B's article is counted for nobody: it is no article of theirs.
  'POST /v1/me/article-suggestions/shown': (_, b) => [
    probe('customer', 'POST', '/v1/me/article-suggestions/shown', 204, { articleIds: [b.articleId] }),
    probe('groupCustomer', 'POST', '/v1/me/article-suggestions/shown', 204, { articleIds: [b.articleId] }),
  ],
  'GET /v1/me/articles/{id}': (_, b) => [probe('customer', 'GET', `/v1/me/articles/${b.articleId}`, NOT_FOUND), probe('groupCustomer', 'GET', `/v1/me/articles/${b.articleId}`, NOT_FOUND)],
  'PUT /v1/me/articles/{id}/reading': (_, b) => [
    probe('customer', 'PUT', `/v1/me/articles/${b.articleId}/reading`, NOT_FOUND, { place: 'ACADEMY', resolved: true }),
    probe('groupCustomer', 'PUT', `/v1/me/articles/${b.articleId}/reading`, NOT_FOUND, { place: 'ACADEMY', resolved: true }),
  ],
  'PUT /v1/me/articles/{id}/completion': (_, b) => [
    probe('customer', 'PUT', `/v1/me/articles/${b.articleId}/completion`, NOT_FOUND, { number: 1 }),
    probe('groupCustomer', 'PUT', `/v1/me/articles/${b.articleId}/completion`, NOT_FOUND, { number: 1 }),
  ],
  'GET /v1/me/articles/{id}/images/{imageId}': (_, b) => [
    probe('customer', 'GET', `/v1/me/articles/${b.articleId}/images/${b.articleImageId}`, NOT_FOUND),
    probe('groupCustomer', 'GET', `/v1/me/articles/${b.articleId}/images/${b.articleImageId}`, NOT_FOUND),
  ],
  'GET /v1/me/articles/{id}/videos/{videoId}': (_, b) => [
    probe('customer', 'GET', `/v1/me/articles/${b.articleId}/videos/${b.articleVideoId}`, NOT_FOUND),
    probe('groupCustomer', 'GET', `/v1/me/articles/${b.articleId}/videos/${b.articleVideoId}`, NOT_FOUND),
  ],
  'GET /v1/me/articles/{id}/captions/{captionsId}': (_, b) => [
    probe('customer', 'GET', `/v1/me/articles/${b.articleId}/captions/${b.articleCaptionsId}`, NOT_FOUND),
    probe('groupCustomer', 'GET', `/v1/me/articles/${b.articleId}/captions/${b.articleCaptionsId}`, NOT_FOUND),
  ],
  // ADR-0118 §10: B's ticket is not A's customer's: "not found" for a customer of A's product and of A's group.
  'PUT /v1/me/tickets/{id}/custom-fields': (_, b) => [
    probe('customer', 'PUT', `/v1/me/tickets/${b.ticketId}/custom-fields`, NOT_FOUND, { values: { hijack: 'x' } }),
    probe('groupCustomer', 'PUT', `/v1/me/tickets/${b.ticketId}/custom-fields`, NOT_FOUND, { values: { hijack: 'x' } }),
  ],
  // ADR-0116 §9: A's group answers its own aliases only; a product's widget is the generic 401.
  'GET /v1/me/aliases': () => [probe('groupCustomer', 'GET', '/v1/me/aliases', 200), probe('customer', 'GET', '/v1/me/aliases', 401)],
  // ADR-0111 §1: a customer's pending upload is their own, in their product; a request without a file stores nothing anywhere (INVALID_ATTACHMENT).
  'POST /v1/me/attachments': () => [probe('customer', 'POST', '/v1/me/attachments', 422, {}), probe('groupCustomer', 'POST', '/v1/me/attachments', 422, {})],
  // ADR-0162 §3: the limits and types of the installation, the same for every customer and of no organization.
  'GET /v1/me/attachments/rules': () => [probe('customer', 'GET', '/v1/me/attachments/rules', 200), probe('groupCustomer', 'GET', '/v1/me/attachments/rules', 200)],
  // ADR-0107 §18: public by the product-key: A's customer headers name A's product, whose appearance it reads; without a key nothing is found.
  'GET /v1/widget/appearance': () => [probe('customer', 'GET', '/v1/widget/appearance', 200), probe('anonymous', 'GET', '/v1/widget/appearance', NOT_FOUND)],
  // ADR-0107 §21: public by the product in the course; a reference that is not the product's current logo is the same 404, B's product included.
  'GET /v1/widget/logos/{productId}/{ref}': (_, b) => [probe('anonymous', 'GET', `/v1/widget/logos/${b.productId}/${'a'.repeat(32)}-${'b'.repeat(16)}`, NOT_FOUND)],
  // ADR-0113: the same file for every page, of no tenant; the test app carries no bundle, so both URLs are the one 404.
  'GET /v1/widget/tasu/{category}/{file}': () => [probe('anonymous', 'GET', '/v1/widget/tasu/construction/searching.webp', NOT_FOUND), probe('attacker', 'GET', '/v1/widget/tasu/construction/searching.webp', NOT_FOUND)],
  'GET /v1/widget/tasuke-widget.js': () => [probe('anonymous', 'GET', '/v1/widget/tasuke-widget.js', NOT_FOUND), probe('attacker', 'GET', '/v1/widget/tasuke-widget.js', NOT_FOUND)],
  'GET /v1/widget/{version}/tasuke-widget.js': () => [probe('anonymous', 'GET', '/v1/widget/0.10.0/tasuke-widget.js', NOT_FOUND)],
  'GET /v1/widget/tasuke-academy.js': () => [probe('anonymous', 'GET', '/v1/widget/tasuke-academy.js', NOT_FOUND), probe('attacker', 'GET', '/v1/widget/tasuke-academy.js', NOT_FOUND)],
  'GET /v1/widget/{version}/tasuke-academy.js': () => [probe('anonymous', 'GET', '/v1/widget/0.10.0/tasuke-academy.js', NOT_FOUND)],
  // SP-17: the attacker's own notices; an id of B is no notice of theirs, and reading all marks only A's.
  'GET /v1/me/notifications': () => [probe('attacker', 'GET', '/v1/me/notifications', 200)],
  'GET /v1/me/notifications/unread-count': () => [probe('attacker', 'GET', '/v1/me/notifications/unread-count', 200)],
  'POST /v1/me/notifications/{id}/read': () => [probe('attacker', 'POST', `/v1/me/notifications/${B_NOTICE_ID}/read`, NOT_FOUND)],
  'POST /v1/me/notifications/read-all': () => [probe('attacker', 'POST', '/v1/me/notifications/read-all', 204)],
  'GET /v1/me/account-notices': () => [probe('attacker', 'GET', '/v1/me/account-notices', 200)],
  // Following contacts and companies (ADR-0140 §1): B's contact and company are not readable in A, and dropping what A never followed changes nothing.
  'GET /v1/me/subscriptions': () => [probe('attacker', 'GET', '/v1/me/subscriptions', 200)],
  'PUT /v1/me/subscriptions/contacts/{id}': (_, b) => [probe('attacker', 'PUT', `/v1/me/subscriptions/contacts/${b.contactId}`, NOT_FOUND)],
  'PUT /v1/me/subscriptions/companies/{id}': (_, b) => [probe('attacker', 'PUT', `/v1/me/subscriptions/companies/${b.companyId}`, NOT_FOUND)],
  'DELETE /v1/me/subscriptions/contacts/{id}': (_, b) => [probe('attacker', 'DELETE', `/v1/me/subscriptions/contacts/${b.contactId}`, 204)],
  'DELETE /v1/me/subscriptions/companies/{id}': (_, b) => [probe('attacker', 'DELETE', `/v1/me/subscriptions/companies/${b.companyId}`, 204)],
  // ADR-0140 §5: whether the signed-in agent can receive direct messages, from A's own installation only.
  'GET /v1/me/slack-direct-messages': () => [probe('attacker', 'GET', '/v1/me/slack-direct-messages', 200)],
  'GET /v1/me/account-notices/unread-count': () => [answering(probe('attacker', 'GET', '/v1/me/account-notices/unread-count', 200), { unreadCount: 0 })],
  'POST /v1/me/account-notices/{id}/read': () => [probe('attacker', 'POST', `/v1/me/account-notices/${B_ACCOUNT_NOTICE_ID}/read`, NOT_FOUND)],
  'GET /v1/me/mcp-grants': () => [answering(probe('attacker', 'GET', '/v1/me/mcp-grants', 200), { items: [] })],
  'DELETE /v1/me/mcp-grants/{grantId}': () => [probe('attacker', 'DELETE', `/v1/me/mcp-grants/${B_MCP_GRANT_ID}`, NOT_FOUND)],
  // ADR-0056 §5: «Mis derivaciones» lists the attacker's own help desk escalations; B's teams are never theirs.
  'GET /v1/me/escalations/state-counts': () => [probe('attacker', 'GET', '/v1/me/escalations/state-counts?scope=all', 200)],
  'GET /v1/me/escalations': () => [probe('attacker', 'GET', '/v1/me/escalations?scope=all', 200)],
  // Products and their configuration.
  'GET /v1/products': () => [probe('attacker', 'GET', '/v1/products', 200)],
  'POST /v1/products': () => [probe('attacker', 'POST', '/v1/products', 201, { name: 'Alpha Two', prefix: 'TWO', timeZone: 'America/Santiago' })],
  'GET /v1/products/{productId}': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}`, NOT_FOUND)],
  'PUT /v1/products/{productId}/name': (_, b) => [probe('attacker', 'PUT', `/v1/products/${b.productId}/name`, NOT_FOUND, { name: 'Hijack' })],
  'POST /v1/products/{productId}/deactivate': (_, b) => [probe('attacker', 'POST', `/v1/products/${b.productId}/deactivate`, NOT_FOUND)],
  'DELETE /v1/products/{productId}': (_, b) => [probe('attacker', 'DELETE', `/v1/products/${b.productId}`, NOT_FOUND)],
  'GET /v1/products/{productId}/usages': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/usages`, NOT_FOUND)],
  'POST /v1/products/{productId}/reactivate': (_, b) => [probe('attacker', 'POST', `/v1/products/${b.productId}/reactivate`, NOT_FOUND)],
  'GET /v1/products/{productId}/agents': (_, b) => [ownRows(probe('attacker', 'GET', `/v1/products/${b.productId}/agents`, 200))], // A's agents only (the forged role names B's id)
  // The directory of contacts (ADR-0057): B's contact is nobody's in A, by its id or through B's company, even for an attacker whose forged memberships name B's product.
  'GET /v1/contacts': (_, b) => [probe('attacker', 'GET', '/v1/contacts', 200), probe('attacker', 'GET', `/v1/contacts?companyId=${b.companyId}`, 200), probe('attacker', 'GET', `/v1/contacts?productId=${b.productId}`, 200)],
  'POST /v1/contacts/search': (_, b) => [probe('attacker', 'POST', '/v1/contacts/search', 200, { q: 'canary' }), probe('attacker', 'POST', '/v1/contacts/search', 200, { q: 'canary', companyId: b.companyId, productId: b.productId })],
  'GET /v1/contacts/{contactId}': (_, b) => [probe('attacker', 'GET', `/v1/contacts/${b.contactId}`, NOT_FOUND)],
  'PUT /v1/products/{productId}/contacts/{contactId}/company': (a, b) => [
    probe('attacker', 'PUT', `/v1/products/${b.productId}/contacts/${b.contactId}/company`, NOT_FOUND, { companyId: b.companyId }),
    probe('attacker', 'PUT', `/v1/products/${a.productId}/contacts/${a.contactId}/company`, NOT_FOUND, { companyId: b.companyId }),
  ],
  'PUT /v1/products/{productId}/customer-identity': (_, b) => [
    probe('attacker', 'PUT', `/v1/products/${b.productId}/customer-identity`, NOT_FOUND, { issuer: 'https://auth.hijack.example.com', jwksUri: 'https://keys.hijack.example.com/jwks.json' }),
  ],
  'GET /v1/products/{productId}/acknowledgement': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/acknowledgement`, NOT_FOUND)],
  // ADR-0085 §9: the legacy notice PUTs are gone for everyone (410), so they name nothing of B either.
  'PUT /v1/products/{productId}/acknowledgement': (_, b) => [probe('attacker', 'PUT', `/v1/products/${b.productId}/acknowledgement`, 410, { enabled: false, template: null })],
  'GET /v1/products/{productId}/escalation-notice': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/escalation-notice`, NOT_FOUND)],
  'PUT /v1/products/{productId}/escalation-notice': (_, b) => [probe('attacker', 'PUT', `/v1/products/${b.productId}/escalation-notice`, 410, { enabled: false, template: null })],
  'GET /v1/products/{productId}/sla': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/sla`, NOT_FOUND)],
  'PUT /v1/products/{productId}/sla': (_, b) => [probe('attacker', 'PUT', `/v1/products/${b.productId}/sla`, NOT_FOUND, SLA_BODY)],
  // ADR-0060: B's default SLA policy has B's product id, so it is also the id of a policy of B to point at from A.
  'GET /v1/products/{productId}/sla/policies': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/sla/policies`, NOT_FOUND)],
  'POST /v1/products/{productId}/sla/policies': (_, b) => [probe('attacker', 'POST', `/v1/products/${b.productId}/sla/policies`, NOT_FOUND, SLA_POLICY_BODY)],
  'PUT /v1/products/{productId}/sla/policies/{policyId}': (a, b) => [
    probe('attacker', 'PUT', `/v1/products/${b.productId}/sla/policies/${b.productId}`, NOT_FOUND, SLA_POLICY_BODY),
    probe('attacker', 'PUT', `/v1/products/${a.productId}/sla/policies/${b.productId}`, NOT_FOUND, SLA_POLICY_BODY),
  ],
  'DELETE /v1/products/{productId}/sla/policies/{policyId}': (a, b) => [
    probe('attacker', 'DELETE', `/v1/products/${b.productId}/sla/policies/${b.productId}`, NOT_FOUND),
    probe('attacker', 'DELETE', `/v1/products/${a.productId}/sla/policies/${b.productId}`, NOT_FOUND),
  ],
  'PUT /v1/products/{productId}/sla/default-policy': (a, b) => [
    probe('attacker', 'PUT', `/v1/products/${b.productId}/sla/default-policy`, NOT_FOUND, { policyId: b.productId }),
    probe('attacker', 'PUT', `/v1/products/${a.productId}/sla/default-policy`, NOT_FOUND, { policyId: b.productId }),
  ],
  'GET /v1/products/{productId}/sla/companies': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/sla/companies`, NOT_FOUND)],
  'PUT /v1/products/{productId}/sla/companies/{companyId}': (a, b) => [
    probe('attacker', 'PUT', `/v1/products/${b.productId}/sla/companies/${b.companyId}`, NOT_FOUND, { policyId: null }),
    probe('attacker', 'PUT', `/v1/products/${a.productId}/sla/companies/${b.companyId}`, NOT_FOUND, { policyId: null }),
    probe('attacker', 'PUT', `/v1/products/${a.productId}/sla/companies/${a.companyId}`, NOT_FOUND, { policyId: b.productId }),
  ],
  'GET /v1/companies/{companyId}/sla-policies': (_, b) => [probe('attacker', 'GET', `/v1/companies/${b.companyId}/sla-policies`, NOT_FOUND)],
  'GET /v1/products/{productId}/reply-settings': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/reply-settings`, NOT_FOUND)],
  // The images of a product's signature (ADR-0087 §5): B's, through B's product and through A's own, are both unknown to A.
  'GET /v1/products/{productId}/reply-settings/signature-attachments': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/reply-settings/signature-attachments`, NOT_FOUND)],
  'POST /v1/products/{productId}/reply-settings/signature-attachments': (_, b) => [probe('attacker', 'POST', `/v1/products/${b.productId}/reply-settings/signature-attachments`, NOT_FOUND, {})],
  'GET /v1/products/{productId}/reply-settings/signature-attachments/{attachmentId}': (a, b) => [
    probe('attacker', 'GET', `/v1/products/${b.productId}/reply-settings/signature-attachments/${b.signatureAttachmentId}`, NOT_FOUND),
    probe('attacker', 'GET', `/v1/products/${a.productId}/reply-settings/signature-attachments/${b.signatureAttachmentId}`, NOT_FOUND),
  ],
  'DELETE /v1/products/{productId}/reply-settings/signature-attachments/{attachmentId}': (a, b) => [
    probe('attacker', 'DELETE', `/v1/products/${b.productId}/reply-settings/signature-attachments/${b.signatureAttachmentId}`, NOT_FOUND),
    probe('attacker', 'DELETE', `/v1/products/${a.productId}/reply-settings/signature-attachments/${b.signatureAttachmentId}`, NOT_FOUND),
  ],
  'PUT /v1/products/{productId}/reply-settings': (_, b) => [
    probe('attacker', 'PUT', `/v1/products/${b.productId}/reply-settings`, NOT_FOUND, { undoWindowSeconds: 0, senderName: 'PRODUCT_ONLY', signature: null, customerLanguage: 'en' }),
  ],
  'GET /v1/products/{productId}/satisfaction-survey': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/satisfaction-survey`, NOT_FOUND)],
  'GET /v1/products/{productId}/satisfaction-survey/metrics': (_, b) => [
    probe('attacker', 'GET', `/v1/products/${b.productId}/satisfaction-survey/metrics?from=2026-01-01T00:00:00.000Z&to=2026-02-01T00:00:00.000Z`, NOT_FOUND),
  ],
  'GET /v1/products/{productId}/satisfaction-survey/metrics/breakdown': (_, b) => [
    probe('attacker', 'GET', `/v1/products/${b.productId}/satisfaction-survey/metrics/breakdown?from=2026-01-01T00:00:00.000Z&to=2026-02-01T00:00:00.000Z&dimension=topic`, NOT_FOUND),
  ],
  // ADR-0192: a forged role in B's product lists none of its dashboards; B's dashboard, its card and its figures are not found, in B's product nor in A's own.
  'GET /v1/products/{productId}/report-dashboards': (a, b) => [
    answering(probe('attacker', 'GET', `/v1/products/${b.productId}/report-dashboards`, 200), { items: [] }),
    answering(probe('attacker', 'GET', `/v1/products/${a.productId}/report-dashboards`, 200), { items: expect.arrayContaining([expect.objectContaining({ id: a.reportDashboardId })]) as unknown }),
  ],
  'POST /v1/products/{productId}/report-dashboards': (_, b) => [probe('attacker', 'POST', `/v1/products/${b.productId}/report-dashboards`, NOT_FOUND, REPORT_DASHBOARD_BODY)],
  'POST /v1/products/{productId}/report-dashboards/preview': (_, b) => [
    probe('attacker', 'POST', `/v1/products/${b.productId}/report-dashboards/preview`, NOT_FOUND, { from: '2026-01-01', to: '2026-01-31', card: REPORT_CARD }),
  ],
  'GET /v1/products/{productId}/report-dashboards/{reportDashboardId}': (a, b) =>
    [a, b].map(({ productId }) => probe('attacker', 'GET', `/v1/products/${productId}/report-dashboards/${b.reportDashboardId}`, NOT_FOUND)),
  'PUT /v1/products/{productId}/report-dashboards/{reportDashboardId}': (a, b) =>
    [a, b].map(({ productId }) => probe('attacker', 'PUT', `/v1/products/${productId}/report-dashboards/${b.reportDashboardId}`, NOT_FOUND, { ...REPORT_DASHBOARD_BODY, expectedVersion: 1 })),
  'DELETE /v1/products/{productId}/report-dashboards/{reportDashboardId}': (a, b) =>
    [a, b].map(({ productId }) => probe('attacker', 'DELETE', `/v1/products/${productId}/report-dashboards/${b.reportDashboardId}`, NOT_FOUND)),
  'GET /v1/products/{productId}/report-dashboards/{reportDashboardId}/cards/{cardId}/result': (a, b) =>
    [a, b].map(({ productId }) => probe('attacker', 'GET', `/v1/products/${productId}/report-dashboards/${b.reportDashboardId}/cards/${b.reportCardId}/result?from=2026-01-01&to=2026-01-31`, NOT_FOUND)),
  'GET /v1/products/{productId}/report-dashboards/{reportDashboardId}/cards/{cardId}/tickets': (a, b) =>
    [a, b].map(({ productId }) => probe('attacker', 'GET', `/v1/products/${productId}/report-dashboards/${b.reportDashboardId}/cards/${b.reportCardId}/tickets?from=2026-01-01&to=2026-01-31`, NOT_FOUND)),
  // ADR-0192 §8: the same of the ones of the organization, which name no product in the path: A lists its own, and none goes over a product of B.
  'GET /v1/report-dashboards': (a) => [
    answering(probe('attacker', 'GET', '/v1/report-dashboards', 200), { items: [expect.objectContaining({ id: a.organizationReportDashboardId, productIds: [a.productId] }) as unknown] }),
  ],
  'POST /v1/report-dashboards': (a, b) => [probe('attacker', 'POST', '/v1/report-dashboards', NOT_FOUND, { ...REPORT_DASHBOARD_BODY, productIds: [a.productId, b.productId] })],
  'POST /v1/report-dashboards/preview': (a, b) => [
    probe('attacker', 'POST', '/v1/report-dashboards/preview', NOT_FOUND, { from: '2026-01-01', to: '2026-01-31', productIds: [a.productId, b.productId], card: REPORT_CARD }),
  ],
  'GET /v1/report-dashboards/{reportDashboardId}': (_, b) => [probe('attacker', 'GET', `/v1/report-dashboards/${b.organizationReportDashboardId}`, NOT_FOUND)],
  'PUT /v1/report-dashboards/{reportDashboardId}': (a, b) => [
    probe('attacker', 'PUT', `/v1/report-dashboards/${b.organizationReportDashboardId}`, NOT_FOUND, { ...REPORT_DASHBOARD_BODY, productIds: [b.productId], expectedVersion: 1 }),
    probe('attacker', 'PUT', `/v1/report-dashboards/${a.organizationReportDashboardId}`, NOT_FOUND, { ...REPORT_DASHBOARD_BODY, productIds: [a.productId, b.productId], expectedVersion: 1 }),
  ],
  'DELETE /v1/report-dashboards/{reportDashboardId}': (_, b) => [probe('attacker', 'DELETE', `/v1/report-dashboards/${b.organizationReportDashboardId}`, NOT_FOUND)],
  'GET /v1/report-dashboards/{reportDashboardId}/cards/{cardId}/result': (_, b) => [
    probe('attacker', 'GET', `/v1/report-dashboards/${b.organizationReportDashboardId}/cards/${b.reportCardId}/result?from=2026-01-01&to=2026-01-31`, NOT_FOUND),
  ],
  'GET /v1/report-dashboards/{reportDashboardId}/cards/{cardId}/tickets': (_, b) => [
    probe('attacker', 'GET', `/v1/report-dashboards/${b.organizationReportDashboardId}/cards/${b.reportCardId}/tickets?from=2026-01-01&to=2026-01-31`, NOT_FOUND),
  ],
  // ADR-0114 §6: B's report, its role and its tickets' time in status are nobody's to read from A. The PUT of the role is gone for everybody (ADR-0192 §8).
  'GET /v1/products/{productId}/time-in-status-report': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/time-in-status-report`, NOT_FOUND)],
  'GET /v1/products/{productId}/time-in-status-metrics': (_, b) => [
    probe('attacker', 'GET', `/v1/products/${b.productId}/time-in-status-metrics?from=2026-01-01T00:00:00.000Z&to=2026-02-01T00:00:00.000Z`, NOT_FOUND),
  ],
  'PUT /v1/products/{productId}/satisfaction-survey': (_, b) => [probe('attacker', 'PUT', `/v1/products/${b.productId}/satisfaction-survey`, NOT_FOUND, SATISFACTION_SURVEY_PUT)],
  'GET /v1/products/{productId}/widget-appearance': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/widget-appearance`, NOT_FOUND)],
  'GET /v1/products/{productId}/brand': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/brand`, NOT_FOUND)],
  'GET /v1/products/{productId}/public-pages': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/public-pages`, NOT_FOUND)],
  // ADR-0110 §1, §2: B's product receives internal requests (set up below), yet it is never a target in A, and its flag is nobody's to read or change from A.
  'GET /v1/products/{productId}/internal-requests': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/internal-requests`, NOT_FOUND)],
  'PUT /v1/products/{productId}/internal-requests': (_, b) => [probe('attacker', 'PUT', `/v1/products/${b.productId}/internal-requests`, NOT_FOUND, { receivesInternalRequests: false })],
  'GET /v1/internal-request-targets': () => [answering(probe('attacker', 'GET', '/v1/internal-request-targets', 200), { items: [] })],
  // ADR-0095 section 2: B's product takes tickets (it has its help desk), yet A's list of destinations names A's own product only.
  'GET /v1/ticket-move-targets': (a) => [answering(probe('attacker', 'GET', '/v1/ticket-move-targets', 200), { items: [expect.objectContaining({ id: a.productId })] })],
  'GET /v1/products/{productId}/internal-request-metrics': (_, b) => [
    probe('attacker', 'GET', `/v1/products/${b.productId}/internal-request-metrics?from=2026-01-01T00:00:00.000Z&to=2026-02-01T00:00:00.000Z`, NOT_FOUND),
  ],
  // ADR-0164: the product is the one of the key, so the request names nothing of B. A's counts name A's product only.
  'GET /v1/support-indicators': (a) => [answering(probe('service', 'GET', '/v1/support-indicators?date=2026-01-05', 200), expect.objectContaining({ productId: a.productId, createdCount: 0 }))],
  // ADR-0165: the same: the product is the one of the key, and the counts name A's product only.
  'GET /v1/resolution-indicators': (a) => [answering(probe('service', 'GET', '/v1/resolution-indicators?date=2026-01-05', 200), expect.objectContaining({ productId: a.productId, byTopic: [] }))],
  'PUT /v1/products/{productId}/widget-appearance': (_, b) => [probe('attacker', 'PUT', `/v1/products/${b.productId}/widget-appearance`, NOT_FOUND, { radius: 4 })],
  'PUT /v1/products/{productId}/brand': (_, b) => [probe('attacker', 'PUT', `/v1/products/${b.productId}/brand`, NOT_FOUND, { radius: 4 })],
  'PUT /v1/products/{productId}/public-pages': (_, b) => [probe('attacker', 'PUT', `/v1/products/${b.productId}/public-pages`, NOT_FOUND, { header: 'name' })],
  // ADR-0116: B's product groups are not found in A; A's own group never takes B's product or topic (from A's side they name nothing).
  'GET /v1/product-groups': () => [probe('attacker', 'GET', '/v1/product-groups', 200)],
  'POST /v1/product-groups': () => [probe('attacker', 'POST', '/v1/product-groups', 201, { name: 'Alpha Group Two' })],
  'GET /v1/product-groups/{groupId}': (_, b) => [probe('attacker', 'GET', `/v1/product-groups/${b.productGroupId}`, NOT_FOUND)],
  'PUT /v1/product-groups/{groupId}/name': (_, b) => [probe('attacker', 'PUT', `/v1/product-groups/${b.productGroupId}/name`, NOT_FOUND, { name: 'Hijack' })],
  'DELETE /v1/product-groups/{groupId}': (_, b) => [probe('attacker', 'DELETE', `/v1/product-groups/${b.productGroupId}`, NOT_FOUND)],
  'PUT /v1/product-groups/{groupId}/customer-identity': (_, b) => [
    probe('attacker', 'PUT', `/v1/product-groups/${b.productGroupId}/customer-identity`, NOT_FOUND, { issuer: 'https://hijack.example.com', jwksUri: 'https://hijack.example.com/jwks.json' }),
  ],
  'POST /v1/product-groups/{groupId}/members': (a, b) => [
    probe('attacker', 'POST', `/v1/product-groups/${b.productGroupId}/members`, NOT_FOUND, { productId: a.productId }),
    probe('attacker', 'POST', `/v1/product-groups/${a.productGroupId}/members`, NOT_FOUND, { productId: b.productId }),
  ],
  'DELETE /v1/product-groups/{groupId}/members/{productId}': (a, b) => [
    probe('attacker', 'DELETE', `/v1/product-groups/${b.productGroupId}/members/${b.productId}`, NOT_FOUND),
    probe('attacker', 'DELETE', `/v1/product-groups/${a.productGroupId}/members/${b.productId}`, NOT_FOUND),
  ],
  'POST /v1/product-groups/{groupId}/aliases': (a, b) => [
    probe('attacker', 'POST', `/v1/product-groups/${b.productGroupId}/aliases`, NOT_FOUND, { productId: b.productId, topicId: b.topicId }),
    probe('attacker', 'POST', `/v1/product-groups/${a.productGroupId}/aliases`, UNKNOWN_REFERENCE, { productId: b.productId, topicId: b.topicId }),
    probe('attacker', 'POST', `/v1/product-groups/${a.productGroupId}/aliases`, UNKNOWN_REFERENCE, { productId: a.productId, topicId: b.topicId }),
  ],
  'PUT /v1/product-groups/{groupId}/aliases/order': (a, b) => [
    probe('attacker', 'PUT', `/v1/product-groups/${b.productGroupId}/aliases/order`, NOT_FOUND, { aliasIds: [b.aliasId] }),
    // An order of A's group with B's alias is not every alias of A's group exactly once: 422, and neither group changes
    probe('attacker', 'PUT', `/v1/product-groups/${a.productGroupId}/aliases/order`, UNKNOWN_REFERENCE, { aliasIds: [b.aliasId] }),
    probe('attacker', 'PUT', `/v1/product-groups/${a.productGroupId}/aliases/order`, UNKNOWN_REFERENCE, { aliasIds: [a.aliasId, b.aliasId] }),
  ],
  'PUT /v1/product-groups/{groupId}/aliases/{aliasId}/label': (a, b) => [
    probe('attacker', 'PUT', `/v1/product-groups/${b.productGroupId}/aliases/${b.aliasId}/label`, NOT_FOUND, { label: 'Hijack' }),
    probe('attacker', 'PUT', `/v1/product-groups/${a.productGroupId}/aliases/${b.aliasId}/label`, NOT_FOUND, { label: 'Hijack' }),
  ],
  'DELETE /v1/product-groups/{groupId}/aliases/{aliasId}': (a, b) => [
    probe('attacker', 'DELETE', `/v1/product-groups/${b.productGroupId}/aliases/${b.aliasId}`, NOT_FOUND),
    probe('attacker', 'DELETE', `/v1/product-groups/${a.productGroupId}/aliases/${b.aliasId}`, NOT_FOUND),
  ],
  'GET /v1/product-groups/{groupId}/widget-appearance': (_, b) => [probe('attacker', 'GET', `/v1/product-groups/${b.productGroupId}/widget-appearance`, NOT_FOUND)],
  'PUT /v1/product-groups/{groupId}/widget-appearance': (_, b) => [probe('attacker', 'PUT', `/v1/product-groups/${b.productGroupId}/widget-appearance`, NOT_FOUND, { radius: 4 })],
  'GET /v1/product-groups/{groupId}/topics': (_, b) => [probe('attacker', 'GET', `/v1/product-groups/${b.productGroupId}/topics`, NOT_FOUND)],
  'PUT /v1/product-groups/{groupId}/widget-appearance/logos/{theme}': (_, b) => [probe('attacker', 'PUT', `/v1/product-groups/${b.productGroupId}/widget-appearance/logos/light`, NOT_FOUND)],
  'DELETE /v1/product-groups/{groupId}/widget-appearance/logos/{theme}': (_, b) => [probe('attacker', 'DELETE', `/v1/product-groups/${b.productGroupId}/widget-appearance/logos/light`, NOT_FOUND)],
  'GET /v1/product-groups/{groupId}/widget-appearance/logos/{theme}': (_, b) => [probe('attacker', 'GET', `/v1/product-groups/${b.productGroupId}/widget-appearance/logos/light`, NOT_FOUND)],
  // ADR-0107 §21: B's product is not found before any upload is decoded.
  'PUT /v1/products/{productId}/widget-appearance/logos/{theme}': (_, b) => [probe('attacker', 'PUT', `/v1/products/${b.productId}/widget-appearance/logos/light`, NOT_FOUND)],
  'PUT /v1/products/{productId}/brand/logos/{theme}': (_, b) => [probe('attacker', 'PUT', `/v1/products/${b.productId}/brand/logos/light`, NOT_FOUND)],
  'PUT /v1/products/{productId}/public-pages/logos/{theme}': (_, b) => [probe('attacker', 'PUT', `/v1/products/${b.productId}/public-pages/logos/light`, NOT_FOUND)],
  'DELETE /v1/products/{productId}/widget-appearance/logos/{theme}': (_, b) => [probe('attacker', 'DELETE', `/v1/products/${b.productId}/widget-appearance/logos/light`, NOT_FOUND)],
  'DELETE /v1/products/{productId}/brand/logos/{theme}': (_, b) => [probe('attacker', 'DELETE', `/v1/products/${b.productId}/brand/logos/light`, NOT_FOUND)],
  'DELETE /v1/products/{productId}/public-pages/logos/{theme}': (_, b) => [probe('attacker', 'DELETE', `/v1/products/${b.productId}/public-pages/logos/light`, NOT_FOUND)],
  'GET /v1/products/{productId}/widget-appearance/logos/{theme}': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/widget-appearance/logos/light`, NOT_FOUND)],
  'GET /v1/products/{productId}/brand/logos/{theme}': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/brand/logos/light`, NOT_FOUND)],
  'GET /v1/products/{productId}/public-pages/logos/{theme}': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/public-pages/logos/light`, NOT_FOUND)],
  'PUT /v1/products/{productId}/default-new-status': (a, b) => [
    probe('attacker', 'PUT', `/v1/products/${b.productId}/default-new-status`, NOT_FOUND, { statusId: b.statusId }),
    probe('attacker', 'PUT', `/v1/products/${a.productId}/default-new-status`, NOT_FOUND, { statusId: b.statusId }),
  ],
  // Automation rules (ADR-0085 §7): B's product is not a product of A (404 whatever the forged role says), and B's rule names nothing in A's product either.
  'GET /v1/products/{productId}/automation-rules': (a, b) => [
    probe('attacker', 'GET', `/v1/products/${b.productId}/automation-rules`, NOT_FOUND),
    answering(probe('attacker', 'GET', `/v1/products/${a.productId}/automation-rules`, 200), { items: [expect.objectContaining({ id: a.automationRuleId })], version: 1 }),
  ],
  'GET /v1/products/{productId}/automation-rules/labels': (a, b) => [
    probe('attacker', 'GET', `/v1/products/${b.productId}/automation-rules/labels`, NOT_FOUND),
    answering(probe('attacker', 'GET', `/v1/products/${a.productId}/automation-rules/labels`, 200), { items: [expect.objectContaining({ id: a.automationRuleId, name: expect.any(String) as unknown })] }),
  ],
  'POST /v1/products/{productId}/automation-rules': (a, b) => [
    probe('attacker', 'POST', `/v1/products/${b.productId}/automation-rules`, NOT_FOUND, AUTOMATION_RULE_BODY),
    probe('attacker', 'POST', `/v1/products/${a.productId}/automation-rules`, UNKNOWN_REFERENCE, { ...AUTOMATION_RULE_BODY, actions: [{ type: 'SET_TOPIC', topicId: b.topicId }] }),
    probe('attacker', 'POST', `/v1/products/${a.productId}/automation-rules`, UNKNOWN_REFERENCE, { ...AUTOMATION_RULE_BODY, actions: [{ type: 'SET_ASSIGNEE', agentId: b.bobId }] }),
    // ADR-0091 §5: a rule of B's own product naming B's tag, which only the tenancy refuses to the attacker's forged role in it.
    probe('attacker', 'POST', `/v1/products/${b.productId}/automation-rules`, NOT_FOUND, { ...AUTOMATION_RULE_BODY, actions: [{ type: 'ADD_TICKET_TAG', tagId: b.tagId }] }),
    probe('attacker', 'POST', `/v1/products/${b.productId}/automation-rules`, NOT_FOUND, { ...AUTOMATION_RULE_BODY, conditions: { all: [{ field: 'COMPANY_TAG', operator: 'IS', value: b.tagId }], any: [] } }),
    // And B's tag is no tag of A's product, as an action or as a condition: the catalog is per product, so this holds by the catalog as well as by the tenant.
    probe('attacker', 'POST', `/v1/products/${a.productId}/automation-rules`, UNKNOWN_REFERENCE, { ...AUTOMATION_RULE_BODY, actions: [{ type: 'ADD_TICKET_TAG', tagId: b.tagId }] }),
    probe('attacker', 'POST', `/v1/products/${a.productId}/automation-rules`, UNKNOWN_REFERENCE, { ...AUTOMATION_RULE_BODY, actions: [{ type: 'REMOVE_TICKET_TAG', tagId: b.tagId }] }),
    probe('attacker', 'POST', `/v1/products/${a.productId}/automation-rules`, UNKNOWN_REFERENCE, { ...AUTOMATION_RULE_BODY, conditions: { all: [{ field: 'TICKET_TAG', operator: 'IS', value: b.tagId }], any: [] } }),
    probe('attacker', 'POST', `/v1/products/${a.productId}/automation-rules`, UNKNOWN_REFERENCE, { ...AUTOMATION_RULE_BODY, conditions: { all: [], any: [{ field: 'COMPANY_TAG', operator: 'IS', value: b.tagId }] } }),
  ],
  'POST /v1/products/{productId}/automation-rules/reorder': (a, b) => [
    probe('attacker', 'POST', `/v1/products/${b.productId}/automation-rules/reorder`, NOT_FOUND, { ruleIds: [b.automationRuleId], expectedVersion: 1 }),
    probe('attacker', 'POST', `/v1/products/${a.productId}/automation-rules/reorder`, UNKNOWN_REFERENCE, { ruleIds: [a.automationRuleId, b.automationRuleId], expectedVersion: 1 }),
  ],
  // ADR-0144 §4.
  'POST /v1/products/{productId}/automation-rules/status-check': (_, b) => [
    probe('attacker', 'POST', `/v1/products/${b.productId}/automation-rules/status-check`, NOT_FOUND, { trigger: AUTOMATION_RULE_BODY.trigger, conditions: AUTOMATION_RULE_BODY.conditions, action: { type: 'SET_STATUS', statusId: b.statusId } }),
  ],
  // ADR-0148 §4: the number alone never reaches a ticket of B; a number both tenants have is A's.
  'POST /v1/products/{productId}/automation-rules/trial': (_, b) => [
    probe('attacker', 'POST', `/v1/products/${b.productId}/automation-rules/trial`, NOT_FOUND, {
      ticketNumber: 'IBU-1',
      rule: { trigger: AUTOMATION_RULE_BODY.trigger, conditions: AUTOMATION_RULE_BODY.conditions, actions: AUTOMATION_RULE_BODY.actions },
    }),
  ],
  'GET /v1/products/{productId}/automation-rules/{ruleId}': (a, b) => [
    probe('attacker', 'GET', `/v1/products/${b.productId}/automation-rules/${b.automationRuleId}`, NOT_FOUND),
    probe('attacker', 'GET', `/v1/products/${a.productId}/automation-rules/${b.automationRuleId}`, NOT_FOUND),
  ],
  'PUT /v1/products/{productId}/automation-rules/{ruleId}': (a, b) => [
    probe('attacker', 'PUT', `/v1/products/${b.productId}/automation-rules/${b.automationRuleId}`, NOT_FOUND, { ...AUTOMATION_RULE_BODY, expectedVersion: 1 }),
    probe('attacker', 'PUT', `/v1/products/${a.productId}/automation-rules/${b.automationRuleId}`, NOT_FOUND, { ...AUTOMATION_RULE_BODY, expectedVersion: 1 }),
  ],
  'DELETE /v1/products/{productId}/automation-rules/{ruleId}': (a, b) => [
    probe('attacker', 'DELETE', `/v1/products/${b.productId}/automation-rules/${b.automationRuleId}`, NOT_FOUND),
    probe('attacker', 'DELETE', `/v1/products/${a.productId}/automation-rules/${b.automationRuleId}`, NOT_FOUND),
  ],
  'POST /v1/products/{productId}/automation-rules/{ruleId}/enable': (a, b) => [
    probe('attacker', 'POST', `/v1/products/${b.productId}/automation-rules/${b.automationRuleId}/enable`, NOT_FOUND),
    probe('attacker', 'POST', `/v1/products/${a.productId}/automation-rules/${b.automationRuleId}/enable`, NOT_FOUND),
  ],
  'GET /v1/products/{productId}/automation-rules/{ruleId}/runs': (a, b) => [
    probe('attacker', 'GET', `/v1/products/${b.productId}/automation-rules/${b.automationRuleId}/runs`, NOT_FOUND),
    probe('attacker', 'GET', `/v1/products/${a.productId}/automation-rules/${b.automationRuleId}/runs`, NOT_FOUND),
  ],
  'POST /v1/products/{productId}/automation-rules/{ruleId}/disable': (a, b) => [
    probe('attacker', 'POST', `/v1/products/${b.productId}/automation-rules/${b.automationRuleId}/disable`, NOT_FOUND),
    probe('attacker', 'POST', `/v1/products/${a.productId}/automation-rules/${b.automationRuleId}/disable`, NOT_FOUND),
  ],
  // ADR-0118 §2, §4: B's product is no product of A, whatever the forged membership says; a field id of B is never reached.
  'GET /v1/products/{productId}/custom-fields': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/custom-fields`, NOT_FOUND)],
  'POST /v1/products/{productId}/custom-fields': (_, b) => [probe('attacker', 'POST', `/v1/products/${b.productId}/custom-fields`, NOT_FOUND, { key: 'hijack', label: 'Hijack', type: 'TEXT' })],
  'PUT /v1/products/{productId}/custom-fields/order': (_, b) => [probe('attacker', 'PUT', `/v1/products/${b.productId}/custom-fields/order`, NOT_FOUND, { fieldIds: [] })],
  'PUT /v1/products/{productId}/custom-fields/{fieldId}': (_, b) => [
    probe('attacker', 'PUT', `/v1/products/${b.productId}/custom-fields/${b.statusId}`, NOT_FOUND, { label: 'Hijack', help: null, options: [], defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, condition: null }),
  ],
  'POST /v1/products/{productId}/custom-fields/{fieldId}/archive': (_, b) => [probe('attacker', 'POST', `/v1/products/${b.productId}/custom-fields/${b.statusId}/archive`, NOT_FOUND)],
  'POST /v1/products/{productId}/custom-fields/{fieldId}/restore': (_, b) => [probe('attacker', 'POST', `/v1/products/${b.productId}/custom-fields/${b.statusId}/restore`, NOT_FOUND)],
  // ADR-0120 §2, §7: B's field, adopted in B's product, is neither adopted in A's product nor stopped in B's from A.
  'POST /v1/products/{productId}/custom-fields/{fieldId}/adopt': (a, b) => [
    probe('attacker', 'POST', `/v1/products/${b.productId}/custom-fields/${orgFields.b}/adopt`, NOT_FOUND, {}),
    probe('attacker', 'POST', `/v1/products/${a.productId}/custom-fields/${orgFields.b}/adopt`, NOT_FOUND, {}),
  ],
  'POST /v1/products/{productId}/custom-fields/{fieldId}/stop-using': (a, b) => [
    probe('attacker', 'POST', `/v1/products/${b.productId}/custom-fields/${orgFields.b}/stop-using`, NOT_FOUND),
    probe('attacker', 'POST', `/v1/products/${a.productId}/custom-fields/${orgFields.b}/stop-using`, NOT_FOUND),
  ],
  // ADR-0120 §1, §6: the organization's catalog is A's own: B's field is not found from A, B's key is free in A, and A's field never reaches B's product.
  'GET /v1/organization/custom-fields': () => [probe('attacker', 'GET', '/v1/organization/custom-fields', 200)],
  'POST /v1/organization/custom-fields': () => [probe('attacker', 'POST', '/v1/organization/custom-fields', 201, { key: B_ORG_FIELD.key, label: 'Alpha copy', type: 'TEXT' })],
  'PUT /v1/organization/custom-fields/{fieldId}': () => [probe('attacker', 'PUT', `/v1/organization/custom-fields/${orgFields.b}`, NOT_FOUND, { label: 'Hijack', help: null, options: [] })],
  'POST /v1/organization/custom-fields/{fieldId}/archive': () => [probe('attacker', 'POST', `/v1/organization/custom-fields/${orgFields.b}/archive`, NOT_FOUND)],
  'POST /v1/organization/custom-fields/{fieldId}/restore': () => [probe('attacker', 'POST', `/v1/organization/custom-fields/${orgFields.b}/restore`, NOT_FOUND)],
  'POST /v1/organization/custom-fields/{fieldId}/adoptions': (a, b) => [
    probe('attacker', 'POST', `/v1/organization/custom-fields/${orgFields.b}/adoptions`, NOT_FOUND, { productIds: [a.productId] }),
    answering(probe('attacker', 'POST', `/v1/organization/custom-fields/${orgFields.a}/adoptions`, 200, { productIds: [b.productId] }), { products: [{ productId: b.productId, outcome: 'PRODUCT_NOT_FOUND' }] }),
  ],
  // ADR-0120 §5: B's own field cannot become A's organization field, through B's product or named under A's.
  'POST /v1/organization/custom-fields/promotions': (a, b) => [
    probe('attacker', 'POST', '/v1/organization/custom-fields/promotions', NOT_FOUND, { productId: b.productId, fieldId: orgFields.bOwn }),
    probe('attacker', 'POST', '/v1/organization/custom-fields/promotions', NOT_FOUND, { productId: a.productId, fieldId: orgFields.bOwn }),
  ],
  // ADR-0120 §5 «Unificar»: B's organization field is not found from A, and B's own field is never unified into A's field (B's product is no product of A).
  'GET /v1/organization/custom-fields/{fieldId}/unifications': () => [probe('attacker', 'GET', `/v1/organization/custom-fields/${orgFields.b}/unifications`, NOT_FOUND)],
  'POST /v1/organization/custom-fields/{fieldId}/unifications': (a, b) => [
    probe('attacker', 'POST', `/v1/organization/custom-fields/${orgFields.b}/unifications`, NOT_FOUND, { productId: b.productId, localFieldId: orgFields.bOwn }),
    probe('attacker', 'POST', `/v1/organization/custom-fields/${orgFields.a}/unifications`, NOT_FOUND, { productId: b.productId, localFieldId: orgFields.bOwn }),
    probe('attacker', 'POST', `/v1/organization/custom-fields/${orgFields.a}/unifications`, NOT_FOUND, { productId: a.productId, localFieldId: orgFields.bOwn }),
  ],
  'GET /v1/organization/custom-fields/{fieldId}/unifications/{unificationId}': () => [
    probe('attacker', 'GET', `/v1/organization/custom-fields/${orgFields.b}/unifications/${orgFields.bOwn}`, NOT_FOUND),
    probe('attacker', 'GET', `/v1/organization/custom-fields/${orgFields.a}/unifications/${orgFields.bOwn}`, NOT_FOUND),
  ],
  'PUT /v1/products/{productId}/topics/{topicId}/field-rules/{fieldId}': (_, b) => [probe('attacker', 'PUT', `/v1/products/${b.productId}/topics/${b.topicId}/field-rules/${b.statusId}`, NOT_FOUND, { rule: 'REQUIRED' })],
  'DELETE /v1/products/{productId}/topics/{topicId}/field-rules/{fieldId}': (_, b) => [probe('attacker', 'DELETE', `/v1/products/${b.productId}/topics/${b.topicId}/field-rules/${b.statusId}`, NOT_FOUND)],
  'GET /v1/products/{productId}/statuses': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/statuses`, NOT_FOUND)],
  'POST /v1/products/{productId}/statuses': (_, b) => [probe('attacker', 'POST', `/v1/products/${b.productId}/statuses`, NOT_FOUND, { name: 'Hijack', category: 'OPEN' })],
  'POST /v1/products/{productId}/statuses/{statusId}/archive': (_, b) => [probe('attacker', 'POST', `/v1/products/${b.productId}/statuses/${b.statusId}/archive`, NOT_FOUND)],
  'PUT /v1/products/{productId}/statuses/{statusId}/name': (_, b) => [probe('attacker', 'PUT', `/v1/products/${b.productId}/statuses/${b.statusId}/name`, NOT_FOUND, { name: 'Hijack' })],
  'GET /v1/products/{productId}/teams': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/teams`, 200)],
  'POST /v1/products/{productId}/teams': (_, b) => [probe('attacker', 'POST', `/v1/products/${b.productId}/teams`, NOT_FOUND, { name: 'Hijack', level: 2 })],
  'GET /v1/products/{productId}/topics': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/topics`, 200)],
  'POST /v1/products/{productId}/topics': (_, b) => [probe('attacker', 'POST', `/v1/products/${b.productId}/topics`, NOT_FOUND, { name: 'Hijack' })],
  'GET /v1/products/{productId}/tags': (_, b) => [answering(probe('attacker', 'GET', `/v1/products/${b.productId}/tags`, 200), { items: [] })],
  'GET /v1/products/{productId}/aliases': (_, b) => [answering(probe('attacker', 'GET', `/v1/products/${b.productId}/aliases`, 200), { items: [] })],
  'POST /v1/products/{productId}/tags': (_, b) => [probe('attacker', 'POST', `/v1/products/${b.productId}/tags`, NOT_FOUND, { name: 'Hijack' })],
  'GET /v1/products/{productId}/company-tags': (_, b) => [answering(probe('attacker', 'GET', `/v1/products/${b.productId}/company-tags`, 200), { items: [], nextCursor: null })],
  'PUT /v1/products/{productId}/company-tags/{companyId}': (a, b) => [
    probe('attacker', 'PUT', `/v1/products/${b.productId}/company-tags/${b.companyId}`, NOT_FOUND, { tagIds: [] }),
    probe('attacker', 'PUT', `/v1/products/${a.productId}/company-tags/${b.companyId}`, NOT_FOUND, { tagIds: [] }),
    probe('attacker', 'PUT', `/v1/products/${a.productId}/company-tags/${a.companyId}`, UNKNOWN_REFERENCE, { tagIds: [b.tagId] }),
  ],
  'GET /v1/companies/{companyId}/tags': (_, b) => [probe('attacker', 'GET', `/v1/companies/${b.companyId}/tags`, NOT_FOUND)],
  'GET /v1/products/{productId}/workflow-canvas': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/workflow-canvas`, NOT_FOUND)],
  'PUT /v1/products/{productId}/workflow-canvas/edges/{fromStatusId}/{toStatusId}': (a, b) => [
    probe('attacker', 'PUT', `/v1/products/${b.productId}/workflow-canvas/edges/${b.statusId}/${b.statusId}`, NOT_FOUND, { shape: 'straight' }),
    probe('attacker', 'PUT', `/v1/products/${a.productId}/workflow-canvas/edges/${b.statusId}/${b.statusId}`, NOT_FOUND, { shape: 'straight' }), // a status of B on A's canvas
  ],
  'PUT /v1/products/{productId}/workflow-canvas/nodes/{statusId}': (a, b) => [
    probe('attacker', 'PUT', `/v1/products/${b.productId}/workflow-canvas/nodes/${b.statusId}`, NOT_FOUND, { x: 10, y: 10 }),
    probe('attacker', 'PUT', `/v1/products/${a.productId}/workflow-canvas/nodes/${b.statusId}`, NOT_FOUND, { x: 10, y: 10 }), // a status of B on A's canvas
  ],
  'GET /v1/products/{productId}/workflow-versions': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/workflow-versions`, 200)],
  'POST /v1/products/{productId}/workflow-versions': (_, b) => [probe('attacker', 'POST', `/v1/products/${b.productId}/workflow-versions`, NOT_FOUND, { basedOnVersion: 1, transitions: [{ fromStatusId: b.statusId, toStatusId: b.statusId }] })],
  // ADR-0144 §5.
  'POST /v1/products/{productId}/workflow-versions/automation-check': (_, b) => [
    probe('attacker', 'POST', `/v1/products/${b.productId}/workflow-versions/automation-check`, NOT_FOUND, { transitions: [{ fromStatusId: b.statusId, toStatusId: b.statusId }] }),
  ],
  'GET /v1/products/{productId}/workflow-versions/{number}': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/workflow-versions/1`, NOT_FOUND)],
  // ADR-0142: the passes of tickets to the current version of a workflow. A product of B is no product of A's, so nothing of it is seen, started or counted.
  'GET /v1/products/{productId}/ticket-migrations/preview': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/ticket-migrations/preview`, NOT_FOUND)],
  'POST /v1/products/{productId}/ticket-migrations': (_, b) => [probe('attacker', 'POST', `/v1/products/${b.productId}/ticket-migrations`, NOT_FOUND, { toVersion: 1, statusMapping: [] })],
  'GET /v1/products/{productId}/ticket-migrations/{migrationId}': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/ticket-migrations/${b.statusId}`, NOT_FOUND)],
  // Teams.
  'GET /v1/teams/{teamId}': (_, b) => [probe('attacker', 'GET', `/v1/teams/${b.helpDeskId}`, NOT_FOUND)],
  'PUT /v1/teams/{teamId}/level': (_, b) => [probe('attacker', 'PUT', `/v1/teams/${b.specialistsId}/level`, NOT_FOUND, { level: 3 })],
  'PUT /v1/teams/{teamId}/name': (_, b) => [probe('attacker', 'PUT', `/v1/teams/${b.specialistsId}/name`, NOT_FOUND, { name: 'Hijack' })],
  'POST /v1/teams/{teamId}/members': (a, b) => [
    probe('attacker', 'POST', `/v1/teams/${b.helpDeskId}/members`, NOT_FOUND, { agentId: a.bobId }),
    probe('attacker', 'POST', `/v1/teams/${a.helpDeskId}/members`, UNKNOWN_REFERENCE, { agentId: b.bobId }),
  ],
  'DELETE /v1/teams/{teamId}/members/{agentId}': (_, b) => [probe('attacker', 'DELETE', `/v1/teams/${b.helpDeskId}/members/${b.bobId}`, NOT_FOUND)],
  // Tickets.
  'GET /v1/tickets': (_, b) => [
    probe('attacker', 'GET', '/v1/tickets', 200),
    probe('attacker', 'GET', `/v1/tickets?productId=${b.productId}`, 200),
    // ADR-0091 §4: B's ticket has B's tag and its company has it too, so only the tenant keeps it from these filters.
    answering(probe('attacker', 'GET', `/v1/tickets?tagId=${b.tagId}`, 200), NO_TICKETS),
    answering(probe('attacker', 'GET', `/v1/tickets?companyTagId=${b.tagId}`, 200), NO_TICKETS),
    answering(probe('attacker', 'GET', `/v1/tickets?productId=${b.productId}&tagId=${b.tagId}`, 200), NO_TICKETS),
    answering(probe('attacker', 'GET', `/v1/tickets?productId=${b.productId}&companyTagId=${b.tagId}`, 200), NO_TICKETS),
    // ADR-0173 §5: B's ticket is linked to B's bulletin.
    answering(probe('attacker', 'GET', `/v1/tickets?bulletinId=${b.bulletinId}`, 200), NO_TICKETS),
  ],
  'GET /v1/tickets/status-counts': (_, b) => [
    probe('attacker', 'GET', `/v1/tickets/status-counts?productId=${b.productId}`, 200),
    probe('attacker', 'GET', `/v1/tickets/status-counts?productId=${b.productId}&statusIds=${b.statusId}`, 200),
    answering(probe('attacker', 'GET', `/v1/tickets/status-counts?productId=${b.productId}&tagId=${b.tagId}`, 200), { counts: [] }),
    answering(probe('attacker', 'GET', `/v1/tickets/status-counts?productId=${b.productId}&companyTagId=${b.tagId}`, 200), { counts: [] }),
    answering(probe('attacker', 'GET', `/v1/tickets/status-counts?productId=${b.productId}&bulletinId=${b.bulletinId}`, 200), { counts: [] }),
  ],
  'GET /v1/tickets/topic-counts': (_, b) => [answering(probe('attacker', 'GET', `/v1/tickets/topic-counts?productId=${b.productId}&createdFrom=2020-01-01T00:00:00.000Z&createdTo=2099-01-01T00:00:00.000Z`, 200), { counts: [] })],
  // ADR-0082 §5: the text search reads through the tenant chokepoint, like the list: B's tickets (whose subjects say «Canary Subject») never come back to A.
  'POST /v1/tickets/search': (_, b) => [
    probe('attacker', 'POST', '/v1/tickets/search', 200, { q: 'Canary Subject' }),
    probe('attacker', 'POST', '/v1/tickets/search', 200, { q: 'Canary Subject', productId: b.productId }),
    probe('attacker', 'POST', '/v1/tickets/search', 200, { q: 'Canary Subject', tagId: [b.tagId] }),
    probe('attacker', 'POST', '/v1/tickets/search', 200, { q: 'Canary Subject', companyTagId: [b.tagId] }),
    probe('attacker', 'POST', '/v1/tickets/search', 200, { q: 'Canary Subject', bulletinId: b.bulletinId }),
  ],
  // ADR-0082 §2: the organization's own search engine, read and chosen in A only (the store under test has no Atlas Search, so the text indexes are what A can choose).
  'GET /v1/ticket-search/engine': () => [probe('attacker', 'GET', '/v1/ticket-search/engine', 200)],
  'PUT /v1/ticket-search/engine': () => [probe('attacker', 'PUT', '/v1/ticket-search/engine', 200, { engine: 'text' })],
  'GET /v1/mcp-clients': () => [probe('attacker', 'GET', '/v1/mcp-clients', 200)],
  'POST /v1/mcp-signing-keys/rotation': () => [probe('attacker', 'POST', '/v1/mcp-signing-keys/rotation', 409)],
  'PUT /v1/mcp-clients': () => [probe('attacker', 'PUT', '/v1/mcp-clients', 200, { clients: [] })],
  // ADR-0104 §7: the MCP content switches of B's product are not there for A, even through the forged PRODUCT_ADMIN membership; the delegation flag is A's own.
  'GET /v1/products/{productId}/mcp-content': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/mcp-content`, NOT_FOUND)],
  'PUT /v1/products/{productId}/mcp-content': (_, b) => [
    probe('attacker', 'PUT', `/v1/products/${b.productId}/mcp-content`, NOT_FOUND, { conversation: true, internalNotes: true, escalationDialogue: true, ticketData: true, attachments: true }),
  ],
  // ADR-0131: the personal access tokens of B are not there for A, even one stored with the attacker's agent id; A's switch is its own (the probe turns it off, so the
  // answers never depend on the order of the routes: creating is refused with 409 while it is off).
  'GET /v1/me/personal-access-tokens': () => [answering(probe('attacker', 'GET', '/v1/me/personal-access-tokens', 200), { enabled: false, items: [], nextCursor: null })],
  'POST /v1/me/personal-access-tokens': () => [probe('attacker', 'POST', '/v1/me/personal-access-tokens', 409, { name: 'Hijack' })],
  'POST /v1/me/personal-access-tokens/{id}/revocation': () => [probe('attacker', 'POST', `/v1/me/personal-access-tokens/${B_PERSONAL_ACCESS_TOKEN_ID}/revocation`, NOT_FOUND)],
  'GET /v1/personal-access-tokens': () => [probe('attacker', 'GET', '/v1/personal-access-tokens', 200)],
  'POST /v1/personal-access-tokens/{id}/revocation': () => [probe('attacker', 'POST', `/v1/personal-access-tokens/${B_PERSONAL_ACCESS_TOKEN_ID}/revocation`, NOT_FOUND)],
  'GET /v1/personal-access-tokens-setting': () => [probe('attacker', 'GET', '/v1/personal-access-tokens-setting', 200)],
  'PUT /v1/personal-access-tokens-setting': () => [probe('attacker', 'PUT', '/v1/personal-access-tokens-setting', 200, { enabled: false })],
  // ADR-0153: the MCP actions switch of B's product is not there for A; the delegation flag and the reply limit are A's own.
  'GET /v1/products/{productId}/mcp-actions': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/mcp-actions`, NOT_FOUND)],
  'PUT /v1/products/{productId}/mcp-actions': (_, b) => [probe('attacker', 'PUT', `/v1/products/${b.productId}/mcp-actions`, NOT_FOUND, { reply: true })],
  'GET /v1/mcp-actions-delegation': () => [probe('attacker', 'GET', '/v1/mcp-actions-delegation', 200)],
  'PUT /v1/mcp-actions-delegation': () => [probe('attacker', 'PUT', '/v1/mcp-actions-delegation', 200, { productAdminsMayConfigure: true })],
  'GET /v1/mcp-reply-limit': () => [probe('attacker', 'GET', '/v1/mcp-reply-limit', 200)],
  'PUT /v1/mcp-reply-limit': () => [probe('attacker', 'PUT', '/v1/mcp-reply-limit', 200, { perHour: 20 })],
  'GET /v1/mcp-action-limit': () => [probe('attacker', 'GET', '/v1/mcp-action-limit', 200)],
  'PUT /v1/mcp-action-limit': () => [probe('attacker', 'PUT', '/v1/mcp-action-limit', 200, { perHour: 60 })],
  'GET /v1/mcp-content-delegation': () => [probe('attacker', 'GET', '/v1/mcp-content-delegation', 200)],
  'PUT /v1/mcp-content-delegation': () => [probe('attacker', 'PUT', '/v1/mcp-content-delegation', 200, { productAdminsMayConfigure: true })],
  'POST /v1/tickets': (a, b) => [
    probe('service', 'POST', '/v1/tickets', 422, { body: 'Alpha body', requester: { email: 'alpha@customer.example.com' }, topicId: b.topicId }),
    // ADR-0116 §9: B's alias is no alias of A's group, and B's topic is outside the subtree of A's alias.
    probe('groupCustomer', 'POST', '/v1/tickets', 422, { body: 'Alpha body', aliasId: b.aliasId }),
    probe('groupCustomer', 'POST', '/v1/tickets', 422, { body: 'Alpha body', aliasId: a.aliasId, topicId: b.topicId }),
  ],
  // Escalations (ADR-0055): B's escalation and B's ticket are not there for A; B's team is no target of A's ticket, and its queue is nobody's of A.
  'POST /v1/tickets/{id}/escalations': (a, b) => [
    probe('attacker', 'POST', `/v1/tickets/${b.ticketId}/escalations`, NOT_FOUND, { teamId: b.specialistsId, reason: 'Hijack', summary: 'Hijack' }),
    probe('attacker', 'POST', `/v1/tickets/${a.ticketId}/escalations`, UNKNOWN_REFERENCE, { teamId: b.specialistsId, reason: 'Hijack', summary: 'Hijack' }),
  ],
  'GET /v1/tickets/{id}/escalations': (_, b) => [probe('attacker', 'GET', `/v1/tickets/${b.ticketId}/escalations`, NOT_FOUND)],
  'GET /v1/escalations': (_, b) => [probe('attacker', 'GET', `/v1/escalations?teamId=${b.specialistsId}`, 403), probe('attacker', 'GET', `/v1/escalations?teamId=${b.helpDeskId}`, 403)],
  // ADR-0129 §6: B's product has no queue for the attacker, whether it names a team or only the product.
  'GET /v1/escalations/state-counts': (_, b) => [probe('attacker', 'GET', `/v1/escalations/state-counts?teamId=${b.specialistsId}`, 403)],
  'GET /v1/escalations/{id}': (_, b) => [probe('attacker', 'GET', `/v1/escalations/${b.escalationId}`, NOT_FOUND)],
  'POST /v1/escalations/{id}/take': (_, b) => [probe('attacker', 'POST', `/v1/escalations/${b.escalationId}/take`, NOT_FOUND)],
  'PUT /v1/escalations/{id}/assignee': (_, b) => [probe('attacker', 'PUT', `/v1/escalations/${b.escalationId}/assignee`, NOT_FOUND, { agentId: b.bobId })],
  'POST /v1/escalations/{id}/release': (_, b) => [probe('attacker', 'POST', `/v1/escalations/${b.escalationId}/release`, NOT_FOUND)],
  'POST /v1/escalations/{id}/request-information': (_, b) => [probe('attacker', 'POST', `/v1/escalations/${b.escalationId}/request-information`, NOT_FOUND, { question: 'Hijack' })],
  'POST /v1/escalations/{id}/provide-information': (_, b) => [probe('attacker', 'POST', `/v1/escalations/${b.escalationId}/provide-information`, NOT_FOUND, { answer: 'Hijack' })],
  'POST /v1/escalations/{id}/resolve': (_, b) => [probe('attacker', 'POST', `/v1/escalations/${b.escalationId}/resolve`, NOT_FOUND, { resolution: 'Hijack' })],
  'POST /v1/escalations/{id}/return': (_, b) => [probe('attacker', 'POST', `/v1/escalations/${b.escalationId}/return`, NOT_FOUND, { reason: 'Hijack' })],
  'POST /v1/escalations/{id}/redirect': (a, b) => [probe('attacker', 'POST', `/v1/escalations/${b.escalationId}/redirect`, NOT_FOUND, { teamId: a.specialistsId, reason: 'Hijack' })],
  'POST /v1/escalations/{id}/notes': (_, b) => [probe('attacker', 'POST', `/v1/escalations/${b.escalationId}/notes`, NOT_FOUND, { body: 'Hijack' })],
  'POST /v1/escalations/{id}/tickets': (a, b) => [probe('attacker', 'POST', `/v1/escalations/${b.escalationId}/tickets`, NOT_FOUND, { ticketId: a.ticketId })],
  'DELETE /v1/escalations/{id}/tickets/{ticketId}': (_, b) => [probe('attacker', 'DELETE', `/v1/escalations/${b.escalationId}/tickets/${b.ticketId}`, NOT_FOUND)],
  'GET /v1/tickets/{id}': (_, b) => [
    probe('attacker', 'GET', `/v1/tickets/${b.ticketId}`, NOT_FOUND),
    probe('customer', 'GET', `/v1/tickets/${b.ticketId}`, NOT_FOUND),
    probe('groupCustomer', 'GET', `/v1/tickets/${b.ticketId}`, NOT_FOUND), // ADR-0116 §9: B's ticket is in no group of A
  ],
  // ADR-0067 §7: the history of B's ticket is B's; the attacker's forged role in B's product never reaches it.
  'GET /v1/tickets/{id}/activity': (_, b) => [probe('attacker', 'GET', `/v1/tickets/${b.ticketId}/activity`, NOT_FOUND)],
  // ADR-0127 §4: who is in copy on B's ticket is B's; the attacker's forged role in B's product never reaches it.
  'GET /v1/tickets/{id}/participants': (_, b) => [probe('attacker', 'GET', `/v1/tickets/${b.ticketId}/participants`, NOT_FOUND)],
  // ADR-0141 §8: B's ticket names nothing in A, so its copy cannot be changed from A.
  'PATCH /v1/tickets/{id}/participants': (_, b) => [probe('attacker', 'PATCH', `/v1/tickets/${b.ticketId}/participants`, NOT_FOUND, { add: ['hijack@example.com'] })],
  'GET /v1/tickets/{ticketId}/time-in-status': (_, b) => [probe('attacker', 'GET', `/v1/tickets/${b.ticketId}/time-in-status`, NOT_FOUND)],
  'PUT /v1/tickets/{id}/assignee': (a, b) => [
    probe('attacker', 'PUT', `/v1/tickets/${b.ticketId}/assignee`, NOT_FOUND, { agentId: b.bobId }),
    probe('attacker', 'PUT', `/v1/tickets/${a.ticketId}/assignee`, UNKNOWN_REFERENCE, { agentId: b.bobId }),
  ],
  'PUT /v1/tickets/{id}/customer-company': (a, b) => [
    probe('attacker', 'PUT', `/v1/tickets/${b.ticketId}/customer-company`, NOT_FOUND, { companyId: b.companyId }),
    probe('attacker', 'PUT', `/v1/tickets/${a.ticketId}/customer-company`, NOT_FOUND, { companyId: b.companyId }),
  ],
  'GET /v1/tickets/{id}/customer-open-tickets': (_, b) => [probe('attacker', 'GET', `/v1/tickets/${b.ticketId}/customer-open-tickets`, NOT_FOUND)],
  'POST /v1/tickets/{id}/discard': (_, b) => [probe('attacker', 'POST', `/v1/tickets/${b.ticketId}/discard`, NOT_FOUND, { reason: 'SPAM' })],
  'POST /v1/tickets/{id}/messages': (_, b) => [probe('customer', 'POST', `/v1/tickets/${b.ticketId}/messages`, NOT_FOUND, { body: 'Hijack' }), probe('groupCustomer', 'POST', `/v1/tickets/${b.ticketId}/messages`, NOT_FOUND, { body: 'Hijack' })],
  // ADR-0095: B's ticket names nothing in A, and B's product is no destination of A (the problem never repeats its id).
  'POST /v1/tickets/{id}/product-move': (a, b) => [
    probe('attacker', 'POST', `/v1/tickets/${b.ticketId}/product-move`, NOT_FOUND, { productId: a.productId, reason: 'Hijack' }),
    probe('attacker', 'POST', `/v1/tickets/${a.ticketId}/product-move`, NOT_FOUND, { productId: b.productId, reason: 'Hijack' }),
  ],
  'POST /v1/tickets/{id}/messages/{messageId}/split': (a, b) => [
    probe('attacker', 'POST', `/v1/tickets/${b.ticketId}/messages/${b.messageId}/split`, NOT_FOUND),
    probe('attacker', 'POST', `/v1/tickets/${a.ticketId}/messages/${b.messageId}/split`, NOT_FOUND),
    probe('attacker', 'POST', `/v1/tickets/${a.ticketId}/messages/${a.messageId}/split`, NOT_FOUND, { productId: b.productId, reason: 'Hijack' }), // ADR-0095 §10: B's product is no destination of A
  ],
  'GET /v1/tickets/{id}/attachments/{attachmentId}': (a, b) => [
    probe('attacker', 'GET', `/v1/tickets/${b.ticketId}/attachments/${b.messageId}`, NOT_FOUND),
    probe('customer', 'GET', `/v1/tickets/${b.ticketId}/attachments/${b.messageId}`, NOT_FOUND),
    probe('groupCustomer', 'GET', `/v1/tickets/${b.ticketId}/attachments/${b.messageId}`, NOT_FOUND),
    probe('attacker', 'GET', `/v1/tickets/${a.ticketId}/attachments/${b.messageId}`, NOT_FOUND),
  ],
  'POST /v1/tickets/{id}/attachments': (_, b) => [probe('attacker', 'POST', `/v1/tickets/${b.ticketId}/attachments`, NOT_FOUND, {})],
  'POST /v1/tickets/{id}/notes': (_, b) => [probe('attacker', 'POST', `/v1/tickets/${b.ticketId}/notes`, NOT_FOUND, { body: 'Hijack' })],
  'POST /v1/tickets/{id}/replies': (_, b) => [probe('attacker', 'POST', `/v1/tickets/${b.ticketId}/replies`, NOT_FOUND, { body: 'Hijack' })],
  'POST /v1/tickets/{id}/replies/{messageId}/cancel': (a, b) => [
    probe('attacker', 'POST', `/v1/tickets/${b.ticketId}/replies/${b.messageId}/cancel`, NOT_FOUND),
    probe('attacker', 'POST', `/v1/tickets/${a.ticketId}/replies/${b.messageId}/cancel`, NOT_FOUND),
  ],
  'POST /v1/tickets/{id}/replies/{messageId}/resend': (a, b) => [
    probe('attacker', 'POST', `/v1/tickets/${b.ticketId}/replies/${b.messageId}/resend`, NOT_FOUND),
    probe('attacker', 'POST', `/v1/tickets/${a.ticketId}/replies/${b.messageId}/resend`, NOT_FOUND),
  ],
  // ADR-0076 §1: B's tickets are related only in B; from A neither the ticket nor the one it names is there, so nothing is listed, related or unrelated.
  // ADR-0110 §2: B's ticket is not found from A, and B's product (which receives internal requests, set up below) is never a target of A's own ticket.
  'POST /v1/tickets/{id}/internal-requests': (a, b) => [
    probe('attacker', 'POST', `/v1/tickets/${b.ticketId}/internal-requests`, NOT_FOUND, { targetProductId: b.productId, subject: 'Hijack', description: 'Hijack' }),
    probe('attacker', 'POST', `/v1/tickets/${a.ticketId}/internal-requests`, UNKNOWN_REFERENCE, { targetProductId: b.productId, subject: 'Hijack', description: 'Hijack' }),
  ],
  // ADR-0110 §4, §5: B's ticket, its dependencies and where it was born are not found from A; a dependency of B is never one of A's ticket.
  'GET /v1/tickets/{id}/dependencies': (_, b) => [probe('attacker', 'GET', `/v1/tickets/${b.ticketId}/dependencies`, NOT_FOUND)],
  'POST /v1/tickets/{id}/dependencies/{dependentTicketId}/messages': (a, b) => [
    probe('attacker', 'POST', `/v1/tickets/${b.ticketId}/dependencies/${b.relatedTicketId}/messages`, NOT_FOUND, { body: 'Hijack' }),
    probe('attacker', 'POST', `/v1/tickets/${a.ticketId}/dependencies/${b.ticketId}/messages`, NOT_FOUND, { body: 'Hijack' }),
  ],
  // A file of a dependent ticket's conversation is read through B's origin ticket only: from A neither B's ticket nor a dependency of A's own ticket names it.
  'GET /v1/tickets/{id}/dependencies/{dependentTicketId}/attachments/{attachmentId}': (a, b) => [
    probe('attacker', 'GET', `/v1/tickets/${b.ticketId}/dependencies/${b.relatedTicketId}/attachments/${b.messageId}`, NOT_FOUND),
    probe('attacker', 'GET', `/v1/tickets/${a.ticketId}/dependencies/${b.ticketId}/attachments/${b.messageId}`, NOT_FOUND),
  ],
  'GET /v1/tickets/{id}/dependency-origin': (_, b) => [probe('attacker', 'GET', `/v1/tickets/${b.ticketId}/dependency-origin`, NOT_FOUND)],
  'GET /v1/tickets/{id}/related-tickets': (_, b) => [probe('attacker', 'GET', `/v1/tickets/${b.ticketId}/related-tickets`, NOT_FOUND)],
  'POST /v1/tickets/{id}/related-tickets': (a, b) => [
    probe('attacker', 'POST', `/v1/tickets/${b.ticketId}/related-tickets`, NOT_FOUND, { relatedTicketId: b.relatedTicketId }),
    probe('attacker', 'POST', `/v1/tickets/${a.ticketId}/related-tickets`, NOT_FOUND, { relatedTicketId: b.ticketId }),
  ],
  'DELETE /v1/tickets/{id}/related-tickets/{relatedTicketId}': (a, b) => [
    probe('attacker', 'DELETE', `/v1/tickets/${b.ticketId}/related-tickets/${b.relatedTicketId}`, NOT_FOUND),
    probe('attacker', 'DELETE', `/v1/tickets/${a.ticketId}/related-tickets/${b.ticketId}`, NOT_FOUND),
  ],
  // ADR-0076 §3-7: a common reply of B (held in its undo window) is not found from A, and B's related tickets or escalation are no group to answer from A.
  'POST /v1/common-replies': (_, b) => [
    probe('attacker', 'POST', '/v1/common-replies', NOT_FOUND, { group: { kind: 'RELATED', ticketId: b.ticketId }, ticketIds: [b.ticketId, b.relatedTicketId], body: 'Hijack' }),
    probe('attacker', 'POST', '/v1/common-replies', NOT_FOUND, { group: { kind: 'ESCALATION', escalationId: b.escalationId }, ticketIds: [b.ticketId], body: 'Hijack' }),
  ],
  // ADR-0084: B's tickets are not found in A, one by one (200 with each refused, as an unknown id); mixed with A's own, they neither leak nor make the action
  // one of several products (the attacker's forged role in B's product would, if A read B's tickets). The snapshot below proves B's tickets did not change.
  'POST /v1/ticket-bulk-actions': (a, b) => [
    answering(probe('attacker', 'POST', '/v1/ticket-bulk-actions', 200, { ticketIds: [b.ticketId, b.relatedTicketId], action: { type: 'SET_PRIORITY', priority: 'URGENT' } }), {
      results: [notFoundIn(b.ticketId), notFoundIn(b.relatedTicketId)],
    }),
    answering(probe('attacker', 'POST', '/v1/ticket-bulk-actions', 200, { ticketIds: [a.ticketId, b.ticketId], action: { type: 'SET_PRIORITY', priority: 'NORMAL' } }), {
      results: [{ ticketId: a.ticketId, outcome: 'UNCHANGED' }, notFoundIn(b.ticketId)], // A's own ticket is worked on: NORMAL is what it has
    }),
    answering(probe('attacker', 'POST', '/v1/ticket-bulk-actions', 200, { ticketIds: [b.relatedTicketId, b.ticketId], action: { type: 'RELATE', mainTicketId: b.ticketId } }), {
      results: [notFoundIn(b.relatedTicketId), notFoundIn(b.ticketId)],
    }),
    answering(probe('attacker', 'POST', '/v1/ticket-bulk-actions', 200, { ticketIds: [b.ticketId], action: { type: 'DISCARD', reason: 'SPAM' } }), { results: [notFoundIn(b.ticketId)] }),
    answering(probe('attacker', 'POST', '/v1/ticket-bulk-actions', 200, { ticketIds: [a.ticketId, b.ticketId], action: { type: 'LINK_BULLETIN', bulletinId: b.bulletinId } }), {
      results: [{ ticketId: a.ticketId, outcome: 'REFUSED', code: 'BULLETIN_NOT_AVAILABLE' }, notFoundIn(b.ticketId)],
    }),
  ],
  'GET /v1/common-replies/{id}': (_, b) => [probe('attacker', 'GET', `/v1/common-replies/${b.commonReplyId}`, NOT_FOUND)],
  'POST /v1/common-replies/{id}/cancel': (_, b) => [probe('attacker', 'POST', `/v1/common-replies/${b.commonReplyId}/cancel`, NOT_FOUND)],
  'PUT /v1/tickets/{id}/priority': (_, b) => [probe('attacker', 'PUT', `/v1/tickets/${b.ticketId}/priority`, NOT_FOUND, { priority: 'URGENT' })],
  'PUT /v1/tickets/{id}/satisfaction-survey-suppressed': (_, b) => [probe('attacker', 'PUT', `/v1/tickets/${b.ticketId}/satisfaction-survey-suppressed`, NOT_FOUND, { suppressed: true })],
  'POST /v1/tickets/{id}/restore': (_, b) => [probe('attacker', 'POST', `/v1/tickets/${b.ticketId}/restore`, NOT_FOUND)],
  'PUT /v1/tickets/{id}/subject': (_, b) => [probe('attacker', 'PUT', `/v1/tickets/${b.ticketId}/subject`, NOT_FOUND, { subject: 'Hijack' })],
  // ADR-0118 §10: B's ticket names nothing in A.
  'PUT /v1/tickets/{id}/custom-fields': (_, b) => [probe('attacker', 'PUT', `/v1/tickets/${b.ticketId}/custom-fields`, NOT_FOUND, { values: { hijack: 'x' } })],
  'PUT /v1/tickets/{id}/topic': (a, b) => [
    probe('attacker', 'PUT', `/v1/tickets/${b.ticketId}/topic`, NOT_FOUND, { topicId: b.topicId }),
    probe('attacker', 'PUT', `/v1/tickets/${a.ticketId}/topic`, UNKNOWN_REFERENCE, { topicId: b.topicId }),
  ],
  // ADR-0173 §5: B's ticket is not there, and B's bulletin is not available on A's.
  'PUT /v1/tickets/{id}/bulletin': (a, b) => [
    probe('attacker', 'PUT', `/v1/tickets/${b.ticketId}/bulletin`, NOT_FOUND, { bulletinId: null }),
    probe('attacker', 'PUT', `/v1/tickets/${a.ticketId}/bulletin`, UNKNOWN_REFERENCE, { bulletinId: b.bulletinId }),
  ],
  // ADR-0091 §2: B's ticket is not there, and B's tag is not one of A's product, so it is not available on A's ticket.
  'POST /v1/tickets/{id}/tags': (a, b) => [
    probe('attacker', 'POST', `/v1/tickets/${b.ticketId}/tags`, NOT_FOUND, { add: [b.tagId], remove: [] }),
    probe('attacker', 'POST', `/v1/tickets/${a.ticketId}/tags`, UNKNOWN_REFERENCE, { add: [b.tagId], remove: [] }),
  ],
  'POST /v1/tickets/{id}/transitions': (a, b) => [
    probe('attacker', 'POST', `/v1/tickets/${b.ticketId}/transitions`, NOT_FOUND, { statusId: b.statusId }),
    probe('attacker', 'POST', `/v1/tickets/${a.ticketId}/transitions`, 409, { statusId: b.statusId }), // not a status of A's workflow
  ],
  // Triage (ADR-0018, ADR-0051): A's queue (the attacker belongs to a team, so it works it) never shows B's tickets or products, and a ticket of B is nothing to classify from A.
  'GET /v1/triage': () => [probe('attacker', 'GET', '/v1/triage', 200)],
  'GET /v1/triage/tickets': () => [probe('attacker', 'GET', '/v1/triage/tickets', 200)],
  'GET /v1/triage/tickets/{id}': (_, b) => [probe('attacker', 'GET', `/v1/triage/tickets/${b.ticketId}`, NOT_FOUND)],
  'GET /v1/triage/products': () => [probe('attacker', 'GET', '/v1/triage/products', 200)],
  'POST /v1/triage/tickets/{id}/classification': (a, b) => [
    probe('attacker', 'POST', `/v1/triage/tickets/${b.ticketId}/classification`, NOT_FOUND, { productId: b.productId }),
    probe('attacker', 'POST', `/v1/triage/tickets/${a.ticketId}/classification`, NOT_FOUND, { productId: b.productId }),
  ],
  // ADR-0173 §3: the components are the organization's own. B's widgets are no widgets of A, and B's groups and components, which exist, name nothing in A.
  'GET /v1/service-components': () => [probe('attacker', 'GET', '/v1/service-components', 200)],
  'POST /v1/service-components': (_, b) => [
    probe('attacker', 'POST', '/v1/service-components', UNKNOWN_REFERENCE, { name: 'Hijack', visibility: { kind: 'SOME', widgets: [{ kind: 'PRODUCT', id: b.productId }] } }),
    probe('attacker', 'POST', '/v1/service-components', UNKNOWN_REFERENCE, { name: 'Hijack', groupId: b.componentGroupId }),
  ],
  'PUT /v1/service-components/{id}': (_, b) => [probe('attacker', 'PUT', `/v1/service-components/${b.serviceComponentId}`, NOT_FOUND, { name: 'Hijack', groupId: null })],
  'DELETE /v1/service-components/{id}': (_, b) => [probe('attacker', 'DELETE', `/v1/service-components/${b.serviceComponentId}`, NOT_FOUND)],
  'PUT /v1/service-components/order': (a, b) => [
    probe('attacker', 'PUT', '/v1/service-components/order', UNKNOWN_REFERENCE, { groupId: b.componentGroupId, componentIds: [b.serviceComponentId] }),
    probe('attacker', 'PUT', '/v1/service-components/order', UNKNOWN_REFERENCE, { groupId: a.componentGroupId, componentIds: [b.serviceComponentId] }),
  ],
  'POST /v1/component-groups': (_, b) => [probe('attacker', 'POST', '/v1/component-groups', UNKNOWN_REFERENCE, { name: 'Hijack', visibility: { kind: 'SOME', widgets: [{ kind: 'PRODUCT', id: b.productId }] } })],
  'PUT /v1/component-groups/{id}': (_, b) => [probe('attacker', 'PUT', `/v1/component-groups/${b.componentGroupId}`, NOT_FOUND, { name: 'Hijack', visibility: { kind: 'ALL' } })],
  'DELETE /v1/component-groups/{id}': (_, b) => [probe('attacker', 'DELETE', `/v1/component-groups/${b.componentGroupId}`, NOT_FOUND)],
  'PUT /v1/component-groups/order': (_, b) => [probe('attacker', 'PUT', '/v1/component-groups/order', UNKNOWN_REFERENCE, { groupIds: [b.componentGroupId] })],
  // ADR-0173 §8: so are the public status pages: A reads its own, and a page of B's group, which is on, is no page of A.
  'GET /v1/status-pages': () => [probe('attacker', 'GET', '/v1/status-pages', 200)],
  'PATCH /v1/status-pages/settings': () => [probe('attacker', 'PATCH', '/v1/status-pages/settings', 204, { showsUngrouped: true })],
  'PUT /v1/status-pages/{page}/switch': (_, b) => [probe('attacker', 'PUT', `/v1/status-pages/${b.componentGroupId}/switch`, NOT_FOUND, { on: false })],
  'PUT /v1/status-pages/{page}/address': (_, b) => [probe('attacker', 'PUT', `/v1/status-pages/${b.componentGroupId}/address`, NOT_FOUND, { domain: null, slug: 'hijack' })],
  'GET /v1/status-pages/{page}/preview': (_, b) => [probe('attacker', 'GET', `/v1/status-pages/${b.componentGroupId}/preview`, NOT_FOUND)],
  // ADR-0173 §2: B's bulletins, a draft or a published one, are not there for A, and neither B's component nor its company can be named by a bulletin of A.
  'GET /v1/bulletins': () => [probe('attacker', 'GET', '/v1/bulletins', 200)],
  'GET /v1/bulletins/closed': () => [probe('attacker', 'GET', '/v1/bulletins/closed', 200)],
  'GET /v1/bulletins/discarded': () => [probe('attacker', 'GET', '/v1/bulletins/discarded', 200)],
  'GET /v1/bulletins/companies': (a) => [answering(probe('attacker', 'GET', '/v1/bulletins/companies', 200), { items: [{ id: a.companyId, name: `Canary Company ${a.label}` }], nextCursor: null })],
  'POST /v1/bulletins': (a, b) => [hijackedBulletin(b.serviceComponentId), hijackedBulletin(a.serviceComponentId, b.companyId)].map((body) => probe('attacker', 'POST', '/v1/bulletins', UNKNOWN_REFERENCE, body)),
  'GET /v1/bulletins/{id}': (_, b) => [b.bulletinId, b.bulletinDraftId].map((id) => probe('attacker', 'GET', `/v1/bulletins/${id}`, NOT_FOUND)),
  'GET /v1/bulletins/{id}/affected-contacts': (_, b) => [probe('attacker', 'GET', `/v1/bulletins/${b.bulletinId}/affected-contacts`, NOT_FOUND)],
  'PUT /v1/bulletins/{id}': (a, b) => {
    const change = (companyId?: string) => {
      const { kind, title, components, audience } = hijackedBulletin(a.serviceComponentId, companyId);
      return { expectedVersion: 2, kind, title, components, audience };
    };
    return [probe('attacker', 'PUT', `/v1/bulletins/${b.bulletinId}`, NOT_FOUND, change()), probe('attacker', 'PUT', `/v1/bulletins/${a.bulletinId}`, UNKNOWN_REFERENCE, change(b.companyId))];
  },
  'PUT /v1/bulletins/{id}/draft': (a, b) => [
    probe('attacker', 'PUT', `/v1/bulletins/${b.bulletinDraftId}/draft`, NOT_FOUND, { expectedVersion: 1, ...hijackedBulletin(a.serviceComponentId) }),
    probe('attacker', 'PUT', `/v1/bulletins/${a.bulletinDraftId}/draft`, UNKNOWN_REFERENCE, { expectedVersion: 1, ...hijackedBulletin(b.serviceComponentId) }),
    probe('attacker', 'PUT', `/v1/bulletins/${a.bulletinDraftId}/draft`, UNKNOWN_REFERENCE, { expectedVersion: 1, ...hijackedBulletin(a.serviceComponentId, b.companyId) }),
  ],
  'POST /v1/bulletins/{id}/discard': (_, b) => [probe('attacker', 'POST', `/v1/bulletins/${b.bulletinDraftId}/discard`, NOT_FOUND, { expectedVersion: 1 })],
  'POST /v1/bulletins/{id}/publish': (_, b) => [probe('attacker', 'POST', `/v1/bulletins/${b.bulletinDraftId}/publish`, NOT_FOUND, { expectedVersion: 1 })],
  'POST /v1/bulletins/{id}/updates': (_, b) => [probe('attacker', 'POST', `/v1/bulletins/${b.bulletinId}/updates`, NOT_FOUND, { expectedVersion: 2, stage: 'RESOLVED', text: 'Hijack' })],
  'PUT /v1/bulletins/{id}/updates/{updateId}': (a, b) => [
    probe('attacker', 'PUT', `/v1/bulletins/${b.bulletinId}/updates/${b.bulletinUpdateId}`, NOT_FOUND, { expectedVersion: 2, text: 'Hijack' }),
    probe('attacker', 'PUT', `/v1/bulletins/${a.bulletinId}/updates/${b.bulletinUpdateId}`, NOT_FOUND, { expectedVersion: 2, text: 'Hijack' }),
  ],
  'PUT /v1/bulletins/{id}/ignored-components/{componentId}': (a, b) => [
    ...[b.bulletinId, b.bulletinDraftId].map((id) => probe('attacker', 'PUT', `/v1/bulletins/${id}/ignored-components/${a.serviceComponentId}`, NOT_FOUND)),
    probe('attacker', 'PUT', `/v1/bulletins/${a.bulletinId}/ignored-components/${b.serviceComponentId}`, NOT_FOUND),
  ],
  'POST /v1/bulletins/{id}/joined-drafts': (a, b) => [
    probe('attacker', 'POST', `/v1/bulletins/${b.bulletinId}/joined-drafts`, NOT_FOUND, { drafts: [{ id: a.bulletinDraftId, expectedVersion: 1 }] }),
    probe('attacker', 'POST', `/v1/bulletins/${a.bulletinId}/joined-drafts`, NOT_FOUND, { drafts: [{ id: b.bulletinDraftId, expectedVersion: 1 }] }),
  ],
  // ADR-0191 §6: how long A keeps its data, one for each organization; a product of B does not exist in A.
  'GET /v1/privacy/retention': () => [probe('attacker', 'GET', '/v1/privacy/retention', 200)],
  'POST /v1/privacy/retention/preview': (_, b) => [
    probe('attacker', 'POST', '/v1/privacy/retention/preview', 200, { ticketMonths: 24, auditMonths: 24, products: [] }),
    probe('attacker', 'POST', '/v1/privacy/retention/preview', 422, { ticketMonths: 24, auditMonths: 24, products: [{ productId: b.productId, ticketMonths: 1 }] }),
  ],
  'PUT /v1/privacy/retention': (_, b) => [
    probe('attacker', 'PUT', '/v1/privacy/retention', 422, { ticketMonths: 24, auditMonths: 24, products: [{ productId: b.productId, ticketMonths: 1 }], expectedVersion: 0, confirmedTickets: 0 }),
    probe('attacker', 'PUT', '/v1/privacy/retention', 200, { ticketMonths: 24, auditMonths: 24, products: [], expectedVersion: 0, confirmedTickets: 0 }),
  ],
  // B has one that stopped for this very reason: it is not in the list of A, and nothing that A asks for touches it.
  'GET /v1/privacy/retention/external-copies': () => [{ ...probe('attacker', 'GET', '/v1/privacy/retention/external-copies', 200), answers: { items: [] } }],
  'POST /v1/privacy/retention/external-copies/{destination}/{reason}/retry': () => [probe('attacker', 'POST', '/v1/privacy/retention/external-copies/LINEAR/DISCONNECTED/retry', NOTHING_TO_REMOVE)],
  'PUT /v1/privacy/retention/external-copies/{destination}/{reason}': () => [probe('attacker', 'PUT', '/v1/privacy/retention/external-copies/LINEAR/DISCONNECTED', NOTHING_TO_REMOVE, { ids: [B_LINEAR.removalId] })],
  // ADR-0191 §1: what people ask about their own data. B's request exists, and is nothing in A.
  'GET /v1/privacy/requests': () => [probe('attacker', 'GET', '/v1/privacy/requests', 200)],
  'POST /v1/privacy/requests': () => [probe('attacker', 'POST', '/v1/privacy/requests', 201, { kind: 'OBJECTION', email: 'somebody@example.test', askedOn: TTL_SAFE_EPOCH.toISOString().slice(0, 10) })],
  'GET /v1/privacy/requests/{id}': (_, b) => [probe('attacker', 'GET', `/v1/privacy/requests/${b.personalDataRequestId}`, NOT_FOUND)],
  'PUT /v1/privacy/requests/{id}/identity-check': (_, b) => [probe('attacker', 'PUT', `/v1/privacy/requests/${b.personalDataRequestId}/identity-check`, NOT_FOUND, { identityCheck: 'OTHER' })],
  'POST /v1/privacy/requests/{id}/extension': (_, b) => [probe('attacker', 'POST', `/v1/privacy/requests/${b.personalDataRequestId}/extension`, NOT_FOUND, { reason: 'COMPLEX' })],
  'POST /v1/privacy/requests/{id}/person-search': (a, b) => [
    probe('attacker', 'POST', `/v1/privacy/requests/${b.personalDataRequestId}/person-search`, NOT_FOUND, {}),
    probe('attacker', 'POST', `/v1/privacy/requests/${a.personalDataRequestId}/person-search`, 200, { text: 'Canary' }), // it finds only the people of A
  ],
  'PUT /v1/privacy/requests/{id}/person': (a, b) => [
    probe('attacker', 'PUT', `/v1/privacy/requests/${b.personalDataRequestId}/person`, NOT_FOUND, { contactIds: [], copyAddresses: [] }),
    probe('attacker', 'PUT', `/v1/privacy/requests/${a.personalDataRequestId}/person`, 422, { contactIds: [b.contactId], copyAddresses: [] }),
  ],
  'GET /v1/privacy/requests/{id}/erasure': (_, b) => [probe('attacker', 'GET', `/v1/privacy/requests/${b.personalDataRequestId}/erasure`, NOT_FOUND)],
  'PUT /v1/privacy/requests/{id}/kept-tickets/{ticketId}': (a, b) => [
    probe('attacker', 'PUT', `/v1/privacy/requests/${b.personalDataRequestId}/kept-tickets/${b.ticketId}`, NOT_FOUND, { reason: 'LEGAL_DUTY' }),
    probe('attacker', 'PUT', `/v1/privacy/requests/${a.personalDataRequestId}/kept-tickets/${b.ticketId}`, 422, { reason: 'LEGAL_DUTY' }),
  ],
  'DELETE /v1/privacy/requests/{id}/kept-tickets/{ticketId}': (_, b) => [probe('attacker', 'DELETE', `/v1/privacy/requests/${b.personalDataRequestId}/kept-tickets/${b.ticketId}`, NOT_FOUND)],
  'PUT /v1/privacy/requests/{id}/chosen-texts/{textId}': (a, b) => [
    probe('attacker', 'PUT', `/v1/privacy/requests/${b.personalDataRequestId}/chosen-texts/${b.messageId}`, NOT_FOUND),
    probe('attacker', 'PUT', `/v1/privacy/requests/${a.personalDataRequestId}/chosen-texts/${b.messageId}`, 422), // no text of B is one that a request of A may erase
  ],
  'DELETE /v1/privacy/requests/{id}/chosen-texts/{textId}': (_, b) => [probe('attacker', 'DELETE', `/v1/privacy/requests/${b.personalDataRequestId}/chosen-texts/${b.messageId}`, NOT_FOUND)],
  'POST /v1/privacy/requests/{id}/erasure/confirmation': (_, b) => [probe('attacker', 'POST', `/v1/privacy/requests/${b.personalDataRequestId}/erasure/confirmation`, NOT_FOUND, { number: 'PRI-1' })],
  'DELETE /v1/privacy/requests/{id}/erasure/confirmation': (_, b) => [probe('attacker', 'DELETE', `/v1/privacy/requests/${b.personalDataRequestId}/erasure/confirmation`, NOT_FOUND)],
  'POST /v1/privacy/requests/{id}/erasure/retry': (_, b) => [probe('attacker', 'POST', `/v1/privacy/requests/${b.personalDataRequestId}/erasure/retry`, NOT_FOUND)],
  'PUT /v1/privacy/requests/{id}/external-copies/{destination}': (_, b) => [probe('attacker', 'PUT', `/v1/privacy/requests/${b.personalDataRequestId}/external-copies/SLACK`, NOT_FOUND)],
  'POST /v1/privacy/requests/{id}/external-copies/{destination}/retry': (_, b) => [probe('attacker', 'POST', `/v1/privacy/requests/${b.personalDataRequestId}/external-copies/SLACK/retry`, NOT_FOUND)],
  'DELETE /v1/privacy/requests/{id}/external-copies/{destination}': (_, b) => [probe('attacker', 'DELETE', `/v1/privacy/requests/${b.personalDataRequestId}/external-copies/SLACK`, NOT_FOUND)],
  // ADR-0191 §3: the same of the one who asks to see their data. No ticket of B is one whose internal texts a request of A may read.
  'GET /v1/privacy/requests/{id}/disclosure': (a, b) => [
    probe('attacker', 'GET', `/v1/privacy/requests/${b.disclosureRequestId}/disclosure`, NOT_FOUND),
    probe('attacker', 'GET', `/v1/privacy/requests/${a.disclosureRequestId}/disclosure`, 200),
  ],
  'GET /v1/privacy/requests/{id}/internal-texts/{ticketId}': (a, b) => [
    probe('attacker', 'GET', `/v1/privacy/requests/${b.disclosureRequestId}/internal-texts/${b.ticketId}`, NOT_FOUND),
    probe('attacker', 'GET', `/v1/privacy/requests/${a.disclosureRequestId}/internal-texts/${b.ticketId}`, 422),
  ],
  'PUT /v1/privacy/requests/{id}/extract': (_, b) => [probe('attacker', 'PUT', `/v1/privacy/requests/${b.disclosureRequestId}/extract`, NOT_FOUND, { text: 'Hijack' })],
  'POST /v1/privacy/requests/{id}/file': (_, b) => [probe('attacker', 'POST', `/v1/privacy/requests/${b.disclosureRequestId}/file`, NOT_FOUND, { language: 'es' })],
  'GET /v1/privacy/requests/{id}/file': (_, b) => [probe('attacker', 'GET', `/v1/privacy/requests/${b.disclosureRequestId}/file`, NOT_FOUND)],
  // ADR-0191 §5: and of who asks to freeze their data. No ticket of B goes on in a request of A, and who is frozen in B is nobody in A.
  'GET /v1/privacy/requests/{id}/freeze': (a, b) => [
    probe('attacker', 'GET', `/v1/privacy/requests/${b.freezeRequestId}/freeze`, NOT_FOUND),
    probe('attacker', 'GET', `/v1/privacy/requests/${a.freezeRequestId}/freeze`, 200),
  ],
  'POST /v1/privacy/requests/{id}/freeze': (_, b) => [probe('attacker', 'POST', `/v1/privacy/requests/${b.freezeRequestId}/freeze`, NOT_FOUND)],
  'PUT /v1/privacy/requests/{id}/accepted-tickets/{ticketId}': (a, b) => [
    probe('attacker', 'PUT', `/v1/privacy/requests/${b.freezeRequestId}/accepted-tickets/${b.ticketId}`, NOT_FOUND),
    probe('attacker', 'PUT', `/v1/privacy/requests/${a.freezeRequestId}/accepted-tickets/${b.ticketId}`, 422),
  ],
  'DELETE /v1/privacy/requests/{id}/accepted-tickets/{ticketId}': (_, b) => [probe('attacker', 'DELETE', `/v1/privacy/requests/${b.freezeRequestId}/accepted-tickets/${b.ticketId}`, NOT_FOUND)],
  'GET /v1/privacy/frozen-contacts': () => [probe('attacker', 'GET', '/v1/privacy/frozen-contacts', 200)],
  'POST /v1/privacy/frozen-contacts/{contactId}/unfreeze': (_, b) => [probe('attacker', 'POST', `/v1/privacy/frozen-contacts/${b.frozenContactId}/unfreeze`, NOT_FOUND, { personTold: true })],
  'GET /v1/privacy/requests/{id}/correction': (a, b) => [
    probe('attacker', 'GET', `/v1/privacy/requests/${b.correctionRequestId}/correction`, NOT_FOUND),
    probe('attacker', 'GET', `/v1/privacy/requests/${a.correctionRequestId}/correction`, 200),
  ],
  'POST /v1/privacy/requests/{id}/correction': (a, b) => [
    probe('attacker', 'POST', `/v1/privacy/requests/${b.correctionRequestId}/correction`, NOT_FOUND, { contactId: b.contactId, name: 'Hijack' }),
    probe('attacker', 'POST', `/v1/privacy/requests/${a.correctionRequestId}/correction`, 422, { contactId: b.contactId, name: 'Hijack' }), // no contact of B is who a request of A was marked with
  ],
  'POST /v1/privacy/requests/{id}/answer': (_, b) => [probe('attacker', 'POST', `/v1/privacy/requests/${b.personalDataRequestId}/answer`, NOT_FOUND)],
  'POST /v1/privacy/requests/{id}/rejection': (_, b) => [probe('attacker', 'POST', `/v1/privacy/requests/${b.personalDataRequestId}/rejection`, NOT_FOUND, { reason: 'WITHDRAWN' })],
  // ADR-0173 §6: the connections with the monitoring are the organization's own. B's exists, and is nothing in A.
  'GET /v1/monitoring/connections': () => [probe('attacker', 'GET', '/v1/monitoring/connections', 200)],
  'POST /v1/monitoring/connections': () => [probe('attacker', 'POST', '/v1/monitoring/connections', 201, { tool: 'OTHER', name: 'Another tool' })],
  'GET /v1/monitoring/connections/{id}': (_, b) => [probe('attacker', 'GET', `/v1/monitoring/connections/${b.monitoringConnectionId}`, NOT_FOUND)],
  'GET /v1/monitoring/connections/{id}/signals': (_, b) => [probe('attacker', 'GET', `/v1/monitoring/connections/${b.monitoringConnectionId}/signals`, NOT_FOUND)],
  'PUT /v1/monitoring/connections/{id}': (_, b) => [probe('attacker', 'PUT', `/v1/monitoring/connections/${b.monitoringConnectionId}`, NOT_FOUND, { name: 'Hijack' })],
  'POST /v1/monitoring/connections/{id}/key-rotation': (_, b) => [probe('attacker', 'POST', `/v1/monitoring/connections/${b.monitoringConnectionId}/key-rotation`, NOT_FOUND, { keyPrefix: b.monitoringKey.slice(4, 20) })],
  'DELETE /v1/monitoring/connections/{id}/previous-key': (_, b) => [probe('attacker', 'DELETE', `/v1/monitoring/connections/${b.monitoringConnectionId}/previous-key?keyPrefix=${b.monitoringKey.slice(4, 20)}`, NOT_FOUND)],
  'POST /v1/monitoring/connections/{id}/revocation': (_, b) => [probe('attacker', 'POST', `/v1/monitoring/connections/${b.monitoringConnectionId}/revocation`, NOT_FOUND)],
  // ADR-0173 §7: its services too, and a component of B is none for a service of A.
  'GET /v1/monitoring/services': () => [probe('attacker', 'GET', '/v1/monitoring/services', 200)],
  'POST /v1/monitoring/services': (_, b) => [probe('attacker', 'POST', '/v1/monitoring/services', UNKNOWN_REFERENCE, { names: ['hijack'], componentIds: [b.serviceComponentId] })],
  'PUT /v1/monitoring/services/{id}/components': (a, b) => [
    probe('attacker', 'PUT', `/v1/monitoring/services/${b.monitoredServiceId}/components`, NOT_FOUND, { componentIds: [a.serviceComponentId] }),
    probe('attacker', 'PUT', `/v1/monitoring/services/${a.monitoredServiceId}/components`, UNKNOWN_REFERENCE, { componentIds: [b.serviceComponentId] }),
  ],
  'DELETE /v1/monitoring/services/{id}': (_, b) => [probe('attacker', 'DELETE', `/v1/monitoring/services/${b.monitoredServiceId}`, NOT_FOUND)],
  // Topics.
  'DELETE /v1/topics/{topicId}': (_, b) => [probe('attacker', 'DELETE', `/v1/topics/${b.topicId}`, NOT_FOUND)],
  'POST /v1/topics/{topicId}/archive': (_, b) => [probe('attacker', 'POST', `/v1/topics/${b.topicId}/archive`, NOT_FOUND)],
  'GET /v1/topics/{topicId}/usages': (_, b) => [probe('attacker', 'GET', `/v1/topics/${b.topicId}/usages`, NOT_FOUND)],
  'PUT /v1/topics/{topicId}/name': (_, b) => [probe('attacker', 'PUT', `/v1/topics/${b.topicId}/name`, NOT_FOUND, { name: 'Hijack' })],
  'PUT /v1/topics/{topicId}/parent': (a, b) => [
    probe('attacker', 'PUT', `/v1/topics/${b.topicId}/parent`, NOT_FOUND, { parentTopicId: b.topicId }),
    probe('attacker', 'PUT', `/v1/topics/${a.topicId}/parent`, UNKNOWN_REFERENCE, { parentTopicId: b.topicId }),
  ],
  'POST /v1/topics/{topicId}/restore': (_, b) => [probe('attacker', 'POST', `/v1/topics/${b.topicId}/restore`, NOT_FOUND)],
  'PUT /v1/tags/{tagId}/name': (_, b) => [probe('attacker', 'PUT', `/v1/tags/${b.tagId}/name`, NOT_FOUND, { name: 'Hijack' })],
  'PUT /v1/tags/{tagId}/color': (_, b) => [probe('attacker', 'PUT', `/v1/tags/${b.tagId}/color`, NOT_FOUND, { color: 'red' })],
  'POST /v1/tags/{tagId}/archive': (_, b) => [probe('attacker', 'POST', `/v1/tags/${b.tagId}/archive`, NOT_FOUND)],
  'POST /v1/tags/{tagId}/restore': (_, b) => [probe('attacker', 'POST', `/v1/tags/${b.tagId}/restore`, NOT_FOUND)],
  // Linear (ADR-0124). B is connected, its product linked and its ticket has an issue (`storeLinearOfB`); A has none of them, so every answer below is A's own
  // empty state, and no canary of B's Linear may appear. The webhook (`POST /v1/integrations/linear/webhooks`) is not in the OpenAPI document: it is public, the
  // signature authenticates it and the tenant comes from the signed workspace through the directory (ADR-0124 §7), never from a header or a token.
  'GET /v1/integrations/linear/connection': () => [answering(probe('attacker', 'GET', '/v1/integrations/linear/connection', 200), { configured: false, connection: null })],
  'POST /v1/integrations/linear/connection-attempts': () => [probe('attacker', 'POST', '/v1/integrations/linear/connection-attempts', LINEAR_NOT_CONFIGURED)],
  'POST /v1/integrations/linear/connection': () => [probe('attacker', 'POST', '/v1/integrations/linear/connection', LINEAR_NOT_CONFIGURED, { state: 'a-state-of-b', code: 'a-code-of-b' })],
  'DELETE /v1/integrations/linear/connection': () => [probe('attacker', 'DELETE', '/v1/integrations/linear/connection', NOTHING_TO_REMOVE)],
  'GET /v1/integrations/linear/product-links': () => [answering(probe('attacker', 'GET', '/v1/integrations/linear/product-links', 200), { items: [] })],
  'GET /v1/integrations/linear/teams': () => [probe('attacker', 'GET', '/v1/integrations/linear/teams', LINEAR_NOT_CONNECTED)],
  'GET /v1/integrations/linear/teams/{teamId}/projects': () => [probe('attacker', 'GET', `/v1/integrations/linear/teams/${B_LINEAR.teamId}/projects`, LINEAR_NOT_CONNECTED)],
  'GET /v1/integrations/linear/teams/{teamId}/states': () => [probe('attacker', 'GET', `/v1/integrations/linear/teams/${B_LINEAR.teamId}/states`, LINEAR_NOT_CONNECTED)],
  'GET /v1/products/{productId}/linear': (_, b) => [probe('attacker', 'GET', `/v1/products/${b.productId}/linear`, NOT_FOUND)],
  'PUT /v1/products/{productId}/linear': (_, b) => [
    probe('attacker', 'PUT', `/v1/products/${b.productId}/linear`, NOT_FOUND, {
      teamId: B_LINEAR.teamId,
      projectId: null,
      commentMode: 'INTERNAL_NOTE',
      content: { publicMessages: true, internalNotes: true },
      statusesFromLinear: [],
      statusesToLinear: [],
    }),
  ],
  'DELETE /v1/products/{productId}/linear': (_, b) => [probe('attacker', 'DELETE', `/v1/products/${b.productId}/linear`, NOTHING_TO_REMOVE)],
  'GET /v1/tickets/{ticketId}/linear-issue': (_, b) => [probe('attacker', 'GET', `/v1/tickets/${b.ticketId}/linear-issue`, NOT_FOUND)],
  'POST /v1/tickets/{ticketId}/linear-issue': (_, b) => [probe('attacker', 'POST', `/v1/tickets/${b.ticketId}/linear-issue`, NOT_FOUND)],
};

/** The test app has no Linear OAuth app (no `linear` option): starting or finishing a connection is refused as not configured (409 `LINEAR_NOT_CONFIGURED`). */
const LINEAR_NOT_CONFIGURED = 409;
/** Disconnecting and unlinking are idempotent: with nothing of A's to remove they answer 204, and B's connection and link stay (the snapshot below). */
const NOTHING_TO_REMOVE = 204;
/** A has no Linear connection (B's is invisible to it): what needs one is refused as not connected (409 `LINEAR_NOT_CONNECTED`). */
const LINEAR_NOT_CONNECTED = 409;
/** The certificate that the customer of B was issued of its course (ADR-0170 §7). */
const B_CERTIFICATE = '00000000-0000-7000-8000-0000000000ad';
/** What the link of a certificate ends in, saying it is of this organization. */
const certificateCodeOf = (tenantId: string): string => Buffer.concat([Buffer.from(tenantId.replaceAll('-', ''), 'hex'), Buffer.alloc(16, 7)]).toString('base64url');
/** B's Linear (ADR-0124): its workspace, its product's team and its ticket's issue. Canaries: no answer to A may carry them. */
const B_LINEAR = {
  connectionId: '019a0000-0000-7000-8000-00000000b0d1',
  linkId: '019a0000-0000-7000-8000-00000000b0d2',
  issueRowId: '019a0000-0000-7000-8000-00000000b0d3',
  removalId: '019a0000-0000-7000-8000-00000000b0d8',
  workspaceId: 'b0d4b0d4-0000-4000-8000-00000000b0d4',
  workspaceName: 'Canary Linear Workspace B',
  teamId: 'b0d5b0d5-0000-4000-8000-00000000b0d5',
  teamName: 'Canary Linear Team B',
  issueId: 'b0d6b0d6-0000-4000-8000-00000000b0d6',
  identifier: 'CANB-1',
} as const;

/** Stores B's Linear connection, its product's link and its ticket's issue straight into B's storage (the shapes of `linear_connections`, `linear_product_links`, `linear_ticket_issues`). */
async function storeLinearOfB(world: ReturnType<typeof twoTenantWorld>): Promise<void> {
  const { a, b } = world;
  const now = new Date();
  const data = world.dataOf('b');
  await data.collection('linear_connections').insertOne({
    _id: toBinary(B_LINEAR.connectionId),
    version: 1,
    tenantId: toBinary(b.tenantId),
    workspace: { id: B_LINEAR.workspaceId, name: B_LINEAR.workspaceName, urlKey: 'canary-b' },
    appActorId: 'b0d7b0d7-0000-4000-8000-00000000b0d7',
    accessToken: 'sealed-canary-b-access',
    refreshToken: 'sealed-canary-b-refresh',
    accessExpiresAt: new Date('2999-01-01T00:00:00.000Z'),
    status: 'CONNECTED',
    connectedBy: null,
    connectedAt: now,
    revokedAt: null,
  } as never);
  await data.collection('linear_product_links').insertOne({
    _id: toBinary(B_LINEAR.linkId),
    version: 1,
    tenantId: toBinary(b.tenantId),
    productId: toBinary(b.productId),
    workspaceId: B_LINEAR.workspaceId,
    team: { id: B_LINEAR.teamId, name: B_LINEAR.teamName, key: 'CANB' },
    project: null,
    commentMode: 'INTERNAL_NOTE',
    publicMessages: false,
    internalNotes: false,
    statusesFromLinear: [],
    statusesToLinear: [],
    linkedAt: now,
    linkedBy: null,
    updatedAt: now,
    updatedBy: null,
  } as never);
  await data.collection('article_readings').insertOne({
    _id: toBinary('00000000-0000-7000-8000-0000000000a9'),
    tenantId: toBinary(b.tenantId),
    productId: toBinary(b.productId),
    contactId: toBinary(b.contactId),
    articleId: toBinary(b.articleId),
    place: 'REQUEST',
    readAt: now,
    resolved: false,
    ticketIds: [toBinary(b.ticketId)],
  } as never);
  await data.collection('article_showings').insertOne({
    _id: toBinary('00000000-0000-7000-8000-0000000000aa'),
    tenantId: toBinary(b.tenantId),
    productId: toBinary(b.productId),
    articleId: toBinary(b.articleId),
    hour: now,
    shown: 5,
  } as never);
  await data.collection('learning_progress').insertOne({
    _id: toBinary('00000000-0000-7000-8000-0000000000ab'),
    tenantId: toBinary(b.tenantId),
    contactId: toBinary(b.contactId),
    productId: toBinary(b.productId),
    articles: [{ articleId: toBinary(b.articleId), number: 1, completedAt: now }],
    courses: [{ courseId: toBinary(b.courseId), completedAt: now }],
    exams: [{ examId: toBinary(b.courseId), number: 1, passedAt: now }],
  } as never);
  await data.collection('exam_attempts').insertOne({
    _id: toBinary('00000000-0000-7000-8000-0000000000ac'),
    tenantId: toBinary(b.tenantId),
    productId: toBinary(b.productId),
    examId: toBinary(b.courseId),
    contactId: toBinary(b.contactId),
    attempt: 1,
    number: 1,
    answeredAt: now,
    right: 1,
    total: 1,
    needed: 1,
    passed: true,
    missed: [],
  } as never);
  await data.collection('certificates').insertOne({
    _id: toBinary(B_CERTIFICATE),
    version: 1,
    tenantId: toBinary(b.tenantId),
    productId: toBinary(b.productId),
    contactId: toBinary(b.contactId),
    kind: 'COURSE',
    subjectId: toBinary(b.courseId),
    title: `Canary Course ${b.label}`,
    academyName: `Canary academy ${b.label}`,
    examNumber: 1,
    earnedAt: now,
    earnedOn: '2027-01-03',
    issuedAt: now,
    pii: { name: `Canary Customer ${b.label}` },
    annulment: null,
    link: { code: certificateCodeOf(a.tenantId), shared: true },
  } as never);
  await data.collection('linear_ticket_issues').insertOne({
    _id: toBinary(B_LINEAR.issueRowId),
    version: 1,
    tenantId: toBinary(b.tenantId),
    ticketId: toBinary(b.ticketId),
    productId: toBinary(b.productId),
    workspaceId: B_LINEAR.workspaceId,
    teamId: B_LINEAR.teamId,
    projectId: null,
    linearIssueId: B_LINEAR.issueId,
    identifier: B_LINEAR.identifier,
    url: `https://linear.app/canary-b/issue/${B_LINEAR.identifier}`,
    status: 'CREATED',
    requestedAt: now,
    requestedBy: null,
    createdAt: now,
    detachedAt: null,
  } as never);
  await data.collection('external_removals').insertOne({
    _id: toBinary(B_LINEAR.removalId),
    tenantId: toBinary(b.tenantId),
    requestId: null,
    destination: 'LINEAR',
    ticketId: toBinary(b.ticketId),
    ticketNumber: 'CANB-9',
    place: B_LINEAR.identifier,
    url: `https://linear.app/canary-b/issue/${B_LINEAR.identifier}`,
    trace: { issueId: B_LINEAR.issueId },
    deleteIssue: false,
    state: 'STOPPED',
    reason: 'DISCONNECTED',
    round: 1,
    createdAt: now,
  } as never);
}

/** B's Zendesk import (ADR-0079): its account, its admin's address and one ticket of its run. Canaries: no answer to A may carry them. */
const B_ZENDESK = { subdomain: 'canary-b-zendesk', email: 'canary.b.admin@zendesk.example.com', zendeskId: '987654321' } as const;
/** The id of B's active run, known once `beforeAll` stored it. */
const zendeskOfB = { runId: '' };
/** B's mapping as a body from A: B's brand to B's product and mailbox, B's group to B's help desk. */
const zendeskMappingOf = (b: Tenant) => ({ brands: { '3601': { productId: b.productId, mailboxAddress: 'canary-b@mail.example.com' } }, groups: { '3701': b.helpDeskId } });

/**
 * Stores, through the repositories of `tenant`'s app and inside its tenant, what its organization administrator would have done from the panel: B is connected,
 * mapped, and has an active run with one imported ticket; A has only a setup it finished (so a finish of A is the idempotent 204 and a save of A is refused as
 * finished, whatever the order of the rows).
 */
async function storeZendeskImport(tenant: Tenant, which: 'A' | 'B'): Promise<void> {
  const get = <T>(token: symbol): T => tenant.app.app.get<T>(token, { strict: false });
  await get<TenantContext>(TENANT_CONTEXT).run(tenant.tenantId, async () => {
    const actor: ActorRef = { type: 'AGENT', tenantId: tenant.tenantId, agentId: tenant.bossId, tenantAdmin: true, memberships: [], teamIds: [] };
    const ctx = get<DomainContextFactory>(DOMAIN_CONTEXT_FACTORY).create({ actor });
    const setups = get<ZendeskImportSetupRepository>(ZENDESK_IMPORT_SETUP_REPOSITORY);
    if (which === 'A') {
      const setup = expectOk(ZendeskImportSetup.define(EMPTY_ZENDESK_IMPORT_MAPPING, 'EDITOR', ctx));
      setup.finish(ctx);
      expectOk(await setups.save(setup));
      return;
    }
    const connection = expectOk(ZendeskImportConnection.connect({ subdomain: B_ZENDESK.subdomain, email: B_ZENDESK.email, token: 'sealed-token-of-b' as SealedSecret, requestsPerMinute: undefined, testedAt: ctx.now }, ctx));
    expectOk(await get<ZendeskImportConnectionRepository>(ZENDESK_IMPORT_CONNECTION_REPOSITORY).save(connection));
    const mapping: ZendeskImportMapping = { ...EMPTY_ZENDESK_IMPORT_MAPPING, ...zendeskMappingOf(tenant) };
    expectOk(await setups.save(expectOk(ZendeskImportSetup.define(mapping, 'EDITOR', ctx))));
    const run = expectOk(ZendeskImportRun.queue({ dryRun: false, includeClosed: false, start: { kind: 'CURSOR', cursor: 'canary-b-cursor' } }, ctx));
    expectOk(await get<ZendeskImportRunRepository>(ZENDESK_IMPORT_RUN_REPOSITORY).save(run));
    const items = get<ZendeskImportItemRepository>(ZENDESK_IMPORT_ITEM_REPOSITORY);
    await items.addCollected(run.id, [{ zendeskId: B_ZENDESK.zendeskId, createdAt: ctx.now, zendeskStatus: 'open', onlyIfImported: false }]);
    await items.recordResult(run.id, B_ZENDESK.zendeskId, { outcome: 'imported', number: 'IBU-1', comments: 1 });
    zendeskOfB.runId = run.id;
  });
}

/** B's organization custom field (ADR-0120): its label is a canary no answer to A may carry. */
const B_ORG_FIELD = { key: 'canaryOrgField', label: 'Canary Org Field B' } as const;
/** B's own field of its product (ADR-0120 §5, promotion): its label is a canary too. */
const B_OWN_FIELD = { key: 'canaryOwnField', label: 'Canary Own Field B' } as const;
/** The ids of A's and B's organization fields, known once `beforeAll` stored them (B's adopted in B's product), and of B's own product field. */
const orgFields = { a: '', b: '', bOwn: '' };

/** A refresh token of the right shape that no session holds. */
const UNKNOWN_REFRESH_TOKEN = `tsr_${'A'.repeat(43)}`;
/** A reference of an MCP authorization no transaction holds (ADR-0103 §2): 43 base64url characters, the shape of a real one. */
const UNKNOWN_MCP_TRANSACTION = 'B'.repeat(43);

/**
 * ADR-0030 acceptance: no `/v1` route lets tenant A read or write tenant B. Every probe runs in A's app with A's credentials and B's ids, and must get the answer the API
 * documents (404 for what A cannot see, a list without B), leak none of B's ids or names in its body, and leave every document of B as it was.
 *
 * The attacker is the strongest agent A can have, plus a forgery: A's platform admin, PRODUCT_ADMIN of A's product and member of A's help desk, whose stored memberships ALSO
 * name B's product (PRODUCT_ADMIN) and whom B's help desk lists as a member. So a policy that only compares product and team ids would let it through: only the tenancy stops it.
 */
// ADR-0030 §2: B in the collections A uses, and B in a database of its own on the same cluster. The same table holds in both.
describe.each<[string, WorldLocation]>([
  ['B shares the collections of A', 'SHARED'],
  ['B lives in a database of its own', 'DATABASE'],
])('cross-tenant isolation of every /v1 route (ADR-0030): %s', (_, location) => {
  const world = twoTenantWorld({ b: location });
  let attacker: Headers;

  beforeAll(async () => {
    const { a, b } = world;
    const agents = world.dataOf('a').collection('agents');
    // The forgery, straight into storage: what a bug in a write path (or a hand-edited row) would leave behind.
    await agents.updateOne({ _id: toBinary(a.bossId) }, { $push: { memberships: { productId: toBinary(b.productId), role: 'PRODUCT_ADMIN' } } } as never);
    expect((await world.dataOf('b').collection('teams').updateOne({ _id: toBinary(b.helpDeskId) }, { $push: { members: toBinary(a.bossId) } } as never)).matchedCount).toBe(1);
    // A notice of B for the attacker's agent id: listing, counting and marking it from A must not see it, and read-all must leave it unread.
    await world.dataOf('b').collection('agent_notifications').insertOne({
      _id: toBinary(B_NOTICE_ID),
      tenantId: toBinary(b.tenantId),
      recipientId: toBinary(a.bossId),
      kind: 'TICKET_ASSIGNED',
      ticketId: toBinary(b.ticketId),
      ticketNumber: 'B-NOTICE',
      productId: toBinary(b.productId),
      sourceEventId: toBinary('019a0000-0000-7000-8000-00000000b0b2'),
      createdAt: new Date(),
      readAt: null,
      expiresAt: new Date(Date.now() + 86_400_000),
    } as never);
    await world.dataOf('b').collection('agent_notifications').insertOne({
      _id: toBinary(B_ACCOUNT_NOTICE_ID),
      tenantId: toBinary(b.tenantId),
      recipientId: toBinary(a.bossId),
      kind: 'AGENT_RENAMED',
      ticketId: null,
      ticketNumber: null,
      productId: null,
      rename: { provider: 'b-canary-provider' },
      sourceEventId: toBinary('019a0000-0000-7000-8000-00000000b0b4'),
      createdAt: new Date(),
      readAt: null,
      expiresAt: new Date(Date.now() + 86_400_000),
    } as never);
    await world.dataOf('b').collection('mcp_grants').insertOne({
      _id: toBinary(B_MCP_GRANT_ID),
      version: 1,
      tenantId: toBinary(b.tenantId),
      agentId: toBinary(a.bossId),
      mcpClient: 'claude',
      clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
      provider: 'b-canary-provider',
      subject: 'b-canary-subject',
      scopes: ['mcp:tickets'],
      createdAt: new Date(),
      absoluteExpiresAt: new Date('2999-01-01T00:00:00.000Z'),
      idleExpiresAt: new Date('2999-01-01T00:00:00.000Z'),
      tokenHash: 'b'.repeat(64),
      retiredHashes: [],
      rotatedAt: null,
      revokedAt: null,
      revokedReason: null,
    } as never);
    await world.dataOf('b').collection('personal_access_tokens').insertOne({
      _id: toBinary(B_PERSONAL_ACCESS_TOKEN_ID),
      version: 1,
      tenantId: toBinary(b.tenantId),
      agentId: toBinary(a.bossId),
      name: B_PERSONAL_ACCESS_TOKEN_NAME,
      prefix: 'b'.repeat(16),
      secretHash: 'b'.repeat(64),
      createdAt: new Date(),
      expiresAt: null,
      lastUsedAt: null,
      revokedAt: null,
    } as never);
    // The tombstone of a deleted rule of B (ADR-0085 §5), forged under A's product id: A's labels must never name it.
    await world.dataOf('b').collection('automation_rule_tombstones').insertOne({
      _id: toBinary(B_TOMBSTONE_ID),
      tenantId: toBinary(b.tenantId),
      productId: toBinary(a.productId),
      name: B_TOMBSTONE_NAME,
      deletedAt: new Date(),
    } as never);
    await storeZendeskImport(b, 'B');
    await storeLinearOfB(world);
    await storeZendeskImport(a, 'A');
    // B reads its own run and its report: A's 404 on the same ids below is the tenancy, never a run that is not there.
    const bossOfB = await world.tokenOf('b', b.bossId);
    expect(((await b.http.get('/v1/imports/zendesk/runs/current').set(bossOfB).expect(200)).body as { run: { id: string } }).run.id).toBe(zendeskOfB.runId);
    await b.http.get(`/v1/imports/zendesk/runs/${zendeskOfB.runId}/report`).set(bossOfB).expect(200);
    // And B has what the probes of the tags and of the bulletin look for: their empty answers in A are the tenancy, never something that is not there.
    for (const filter of [`tagId=${b.tagId}`, `companyTagId=${b.tagId}`, `bulletinId=${b.bulletinId}`]) {
      const own = (await b.http.get(`/v1/tickets?productId=${b.productId}&${filter}`).set(bossOfB).expect(200)).body as { items: Array<{ id: string }> };
      expect(own.items.map((item) => item.id)).toEqual([b.ticketId]);
    }
    expect(((await b.http.get(`/v1/products/${b.productId}/company-tags`).set(bossOfB).expect(200)).body as { items: unknown[] }).items).toHaveLength(1);
    // B's product receives internal requests and is B's own target: A's empty list of targets is the tenancy, never a product that does not receive them.
    await b.http.put(`/v1/products/${b.productId}/internal-requests`).set(bossOfB).send({ receivesInternalRequests: true }).expect(204);
    expect(((await b.http.get('/v1/internal-request-targets').set(bossOfB).expect(200)).body as { items: Array<{ id: string }> }).items.map((item) => item.id)).toEqual([b.productId]);
    // B's product takes tickets and is a destination of B's moves: A's list of destinations not naming it is the tenancy.
    expect(((await b.http.get('/v1/ticket-move-targets').set(bossOfB).expect(200)).body as { items: Array<{ id: string }> }).items.map((item) => item.id)).toContain(b.productId);
    expect((await b.http.get('/v1/installation/attachment-retention/preview?days=30&startsFrom=UPLOADED').set(bossOfB).expect(200)).body).toEqual(ONE_SIGNATURE_FILE);
    // B's organization field, adopted in B's product: A's 404 on it below is the tenancy, never a field that is not there. A has one of its own, adopted nowhere.
    orgFields.b = ((await b.http.post('/v1/organization/custom-fields').set(bossOfB).send({ ...B_ORG_FIELD, type: 'TEXT' }).expect(201)).body as { id: string }).id;
    await b.http.post(`/v1/organization/custom-fields/${orgFields.b}/adoptions`).set(bossOfB).send({ productIds: [b.productId] }).expect(200, { products: [{ productId: b.productId, outcome: 'ADOPTED' }] });
    orgFields.bOwn = ((await b.http.post(`/v1/products/${b.productId}/custom-fields`).set(bossOfB).send({ ...B_OWN_FIELD, type: 'TEXT' }).expect(201)).body as { id: string }).id;
    const bossOfA = await world.tokenOf('a', a.bossId);
    orgFields.a = ((await a.http.post('/v1/organization/custom-fields').set(bossOfA).send({ key: 'alphaOrgField', label: 'Alpha field', type: 'TEXT' }).expect(201)).body as { id: string }).id;
    attacker = await world.tokenOf('a', a.bossId);
    ROUTES['POST /v1/auth/exchange'] = () => [probe('anonymous', 'POST', '/v1/auth/exchange', 401, { subjectToken: subjectTokens.exchange })];
    ROUTES['POST /v1/auth/sessions'] = () => [probe('anonymous', 'POST', '/v1/auth/sessions', 401, { subjectToken: subjectTokens.session })];
    subjectTokens.exchange = await b.subjectToken();
    subjectTokens.session = await b.subjectToken();
  });
  const subjectTokens = { exchange: '', session: '' };

  const headersOf = async (as: Caller, a: Tenant): Promise<Headers> => {
    switch (as) {
      case 'attacker':
        return attacker;
      case 'service':
        return a.service;
      case 'customer':
        return a.customer();
      case 'groupCustomer':
        return a.groupCustomer();
      case 'anonymous':
        return {};
    }
  };

  const send = async (a: Tenant, p: Probe): Promise<request.Response> => {
    const verb = { GET: 'get', POST: 'post', PUT: 'put', PATCH: 'patch', DELETE: 'delete' } as const;
    let req = a.http[verb[p.method]](p.path).set(await headersOf(p.as, a));
    if (p.body !== undefined) req = req.send(p.body);
    return req;
  };

  it('has a row for every operation of the API, and none for an operation that is gone', () => {
    const doc = createOpenApiDocument(world.a.app.app);
    const operations = Object.entries(doc.paths).flatMap(([path, item]) =>
      Object.keys(item as object)
        .filter((method) => ['get', 'post', 'put', 'patch', 'delete'].includes(method))
        .map((method) => `${method.toUpperCase()} ${path}`),
    );
    expect(operations.length).toBeGreaterThan(60);
    expect([...operations].sort()).toEqual(Object.keys(ROUTES).sort());
  });

  it.each(Object.keys(ROUTES).sort())('%s: tenant A gets the documented answer, sees nothing of B and changes nothing of B', async (route) => {
    const { a, b } = world;
    const probes = (ROUTES[route] as (a: Tenant, b: Tenant) => Probe[])(a, b);
    expect(probes.length).toBeGreaterThan(0);
    // Ids the probe itself sends come back in a problem's `instance`. B's product id is forged into the attacker's own memberships, so only an answer that
    // shows those rows may carry it (`echoesForged`). Names never may.
    const forged = (p: Probe): ReadonlySet<string> => new Set(p.echoesForged === true ? [b.productId] : []);
    for (const p of probes) {
      const before = await world.snapshotOf(b.tenantId);
      const res = await send(a, p);
      const echoed = `${p.path} ${JSON.stringify(p.body ?? {})}`;
      const leaked = [...b.secrets, B_LINEAR.workspaceName, B_LINEAR.teamName, B_LINEAR.identifier, B_LINEAR.workspaceId, B_ZENDESK.subdomain, B_ZENDESK.email, B_ZENDESK.zendeskId, zendeskOfB.runId, B_ORG_FIELD.label, orgFields.b, B_OWN_FIELD.label, orgFields.bOwn].filter((secret) => !forged(p).has(secret) && !echoed.includes(secret) && JSON.stringify(res.body ?? '').includes(secret));
      expect({ probe: `${p.as} ${p.method} ${p.path}`, status: res.status, leaked }).toEqual({ probe: `${p.as} ${p.method} ${p.path}`, status: p.status, leaked: [] });
      if (p.answers !== undefined) expect(res.body).toEqual(p.answers);
      expect(await world.snapshotOf(b.tenantId)).toEqual(before);
    }
  });

  // F72: the answer itself, not only its status: A's sign-in options list A's provider, never B's canary one. A slug is the organization's own name (a probe above
  // makes A a provider called canary-b too, 'Alpha copy'), so B's provider is told by what only it has: its name and its id.
  it('never lists, counts or marks a notice of B, even one stored with the attacker as its recipient', async () => {
    const { a } = world;
    const list = (await a.http.get('/v1/me/notifications').set(attacker).expect(200)).body as { items: Array<{ id: string }>; unreadCount: number };
    expect(list.items.map((item) => item.id)).not.toContain(B_NOTICE_ID);
    expect(JSON.stringify(list)).not.toContain('B-NOTICE');
    const count = (await a.http.get('/v1/me/notifications/unread-count').set(attacker).expect(200)).body as { unreadCount: number };
    expect(count.unreadCount).toBe(list.items.filter((item) => (item as { readAt?: unknown }).readAt === null).length);
    const stored = await world.dataOf('b').collection('agent_notifications').findOne({ _id: toBinary(B_NOTICE_ID) });
    expect(stored?.['readAt']).toBeNull();
  });

  it('never lists, counts or marks an account notice of B, even one stored with the attacker as its recipient', async () => {
    const { a } = world;
    const list = (await a.http.get('/v1/me/account-notices').set(attacker).expect(200)).body as { items: Array<{ id: string }>; unreadCount: number };
    expect(list.items.map((item) => item.id)).not.toContain(B_ACCOUNT_NOTICE_ID);
    expect(JSON.stringify(list)).not.toContain('b-canary-provider');
    expect(list.unreadCount).toBe(0);
    await a.http.post(`/v1/me/account-notices/${B_ACCOUNT_NOTICE_ID}/read`).set(attacker).expect(404);
    await a.http.post('/v1/me/notifications/read-all').set(attacker).expect(204);
    const stored = await world.dataOf('b').collection('agent_notifications').findOne({ _id: toBinary(B_ACCOUNT_NOTICE_ID) });
    expect(stored?.['readAt']).toBeNull();
  });

  it('never lists or revokes an MCP grant of B, even one stored with the attacker as its agent', async () => {
    const { a } = world;
    expect((await a.http.get('/v1/me/mcp-grants').set(attacker).expect(200)).body).toEqual({ items: [] });
    await a.http.delete(`/v1/me/mcp-grants/${B_MCP_GRANT_ID}`).set(attacker).expect(404);
    const stored = await world.dataOf('b').collection('mcp_grants').findOne({ _id: toBinary(B_MCP_GRANT_ID) });
    expect(stored?.['revokedAt']).toBeNull();
  });

  it('never lists or revokes a personal access token of B, even one stored with the attacker as its agent', async () => {
    const { a } = world;
    expect(JSON.stringify((await a.http.get('/v1/me/personal-access-tokens').set(attacker).expect(200)).body)).not.toContain(B_PERSONAL_ACCESS_TOKEN_NAME);
    const all = (await a.http.get('/v1/personal-access-tokens').set(attacker).expect(200)).body as { items: Array<{ id: string }> };
    expect(all.items.map((item) => item.id)).not.toContain(B_PERSONAL_ACCESS_TOKEN_ID);
    expect(JSON.stringify(all)).not.toContain(B_PERSONAL_ACCESS_TOKEN_NAME);
    await a.http.post(`/v1/me/personal-access-tokens/${B_PERSONAL_ACCESS_TOKEN_ID}/revocation`).set(attacker).expect(404);
    await a.http.post(`/v1/personal-access-tokens/${B_PERSONAL_ACCESS_TOKEN_ID}/revocation`).set(attacker).expect(404);
    const stored = await world.dataOf('b').collection('personal_access_tokens').findOne({ _id: toBinary(B_PERSONAL_ACCESS_TOKEN_ID) });
    expect(stored?.['revokedAt']).toBeNull();
  });

  it('never names a deleted rule of B in the automation labels of A, even one stored under A\'s product', async () => {
    const { a } = world;
    const body = (await a.http.get(`/v1/products/${a.productId}/automation-rules/labels`).set(attacker).expect(200)).body as { items: Array<{ id: string; name: string }> };
    expect(body.items.map((item) => item.id)).toContain(a.automationRuleId);
    expect(body.items.map((item) => item.id)).not.toContain(B_TOMBSTONE_ID);
    expect(JSON.stringify(body)).not.toContain(B_TOMBSTONE_NAME);
  });

  it('shows each status page in its own organization, so the probes that find none tell of the organization', async () => {
    const { a } = world;
    for (const [address, name] of [['canary-system-a', 'Canary System A'], ['tenant-b/canary-system-b', 'Canary System B']] as const) {
      expect((await a.http.get(`/v1/public/status/${address}`).expect(200)).text, address).toContain(name);
    }
  });

  it('lists only A\'s own providers in the sign-in options of A\'s organization', async () => {
    const { a, b } = world;
    const body = (await a.http.get('/v1/auth/sign-in-options').expect(200)).body as { items: Array<{ slug: string; displayName: string }> };
    expect(body.items.map((item) => item.slug)).toContain('canary-a');
    expect(body.items.map((item) => item.displayName)).not.toContain('Staff of canary-b');
    expect(JSON.stringify(body)).not.toContain(b.providerId);
  });

  /**
   * A credential of B is valid everywhere (same signing key, same identity provider, same key sets) and the global directory resolves it to B whichever app serves it
   * (ADR-0030 §3): it is B acting as B. Through A's app, on A's ids, it reads nothing of A and writes nothing of A; what it writes is B's own.
   */
  describe('a credential of tenant B, presented through the app of tenant A', () => {
    it.each<[string, (b: Tenant) => Promise<Headers>, Method, (a: Tenant) => string, object | undefined, number]>([
      ['the agent token of B\'s platform admin, on /v1/me', (b) => world.tokenOf('b', b.bossId), 'GET', () => '/v1/me', undefined, 200],
      ['the agent token of B\'s platform admin, on a ticket of A', (b) => world.tokenOf('b', b.bossId), 'GET', (a) => `/v1/tickets/${a.ticketId}`, undefined, 404],
      ['the API key of B, opening a ticket', (b) => Promise.resolve(b.service), 'POST', () => '/v1/tickets', { body: 'From B', requester: { email: 'b@customer.example.com' } }, 201],
      ['the API key of B, on the support indicators', (b) => Promise.resolve(b.service), 'GET', () => '/v1/support-indicators?date=2026-01-05', undefined, 200],
      ['the API key of B, on the resolution indicators', (b) => Promise.resolve(b.service), 'GET', () => '/v1/resolution-indicators?date=2026-01-05', undefined, 200],
      ['the key of B\'s monitoring, sending a signal', (b) => Promise.resolve({ [MONITORING_KEY_HEADER]: b.monitoringKey }), 'POST', () => '/v1/monitoring/signals', { externalId: '1', signal: 'fired', services: ['invoices-api'] }, 202],
      ['the token of B\'s customer with B\'s product key, on their tickets', (b) => b.customer(), 'GET', () => '/v1/me/tickets', undefined, 200],
      ['the token of B\'s customer with B\'s product key, on a ticket of A', (b) => b.customer(), 'GET', (a) => `/v1/tickets/${a.ticketId}`, undefined, 404],
    ])('%s is resolved to B: nothing of A is read or written', async (_, credential, method, path, body, status) => {
      const { a, b } = world;
      const beforeA = await world.snapshotOf(a.tenantId);
      const verb = { GET: 'get', POST: 'post', PUT: 'put', PATCH: 'patch', DELETE: 'delete' } as const;
      let req = a.http[verb[method]](path(a)).set(await credential(b));
      if (body !== undefined) req = req.send(body);
      const res = await req;
      expect(res.status).toBe(status);
      expect(a.secrets.filter((secret) => !path(a).includes(secret) && JSON.stringify(res.body).includes(secret))).toEqual([]);
      expect(await world.snapshotOf(a.tenantId)).toEqual(beforeA);
    });

    it('the refresh token of B\'s session is refreshed in B and then revoked in B: the new access token names B, and nothing of A changes', async () => {
      const { a, b } = world;
      const beforeA = await world.snapshotOf(a.tenantId);
      const refreshed = (await a.http.post('/v1/auth/sessions/refresh').send({ refreshToken: b.refreshToken }).expect(200)).body as { accessToken: string; refreshToken: string };
      expect(decodeJwt(refreshed.accessToken)['tid']).toBe(b.tenantId);
      expect(((await a.http.get('/v1/me').set({ Authorization: `Bearer ${refreshed.accessToken}` }).expect(200)).body as { id: string }).id).toBe(b.bossId);
      await a.http.post('/v1/auth/sessions/revocation').send({ refreshToken: refreshed.refreshToken }).expect(204);
      const sessions = await world.directory().collection('agent_sessions').find({ tenantId: toBinary(b.tenantId) }).toArray();
      expect(sessions.map((session) => session['revokedReason'] as unknown)).toEqual(['LOGOUT']);
      await a.http.post('/v1/auth/sessions/refresh').send({ refreshToken: refreshed.refreshToken }).expect(401);
      expect(await world.snapshotOf(a.tenantId)).toEqual(beforeA);
    });
  });
});
