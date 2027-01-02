import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { CryptoKey, JWK, JWTVerifyGetKey } from 'jose';
import type { Connection } from 'mongoose';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll } from 'vitest';
import { JoseCustomerTokenVerifier } from '../../src/contacts/infrastructure/jose-customer-token.verifier.js';
import { CreateApiKey } from '../../src/identity/application/create-api-key.js';
import { GrantProductRole } from '../../src/identity/application/grant-product-role.js';
import { LinkAgentIdentity } from '../../src/identity/application/link-agent-identity.js';
import type { AgentTokenIssuer } from '../../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../../src/identity/application/register-agent.js';
import { SetPrivacyOfficer } from '../../src/identity/application/set-privacy-officer.js';
import { SetTenantAdmin } from '../../src/identity/application/set-tenant-admin.js';
import { AGENT_TOKENS } from '../../src/identity/identity.tokens.js';
import { configureProvider } from './identity-providers.js';
import { API_KEY_HEADER } from '../../src/identity/infrastructure/http/api-key.header.js';
import { JoseExternalTokenVerifier } from '../../src/identity/infrastructure/jose-external-token.verifier.js';
import { AddTeamMember } from '../../src/products/application/add-team-member.js';
import { ConfigureCustomerIdentity } from '../../src/products/application/configure-customer-identity.js';
import { CreateProduct } from '../../src/products/application/create-product.js';
import { ChangeTeamLevel } from '../../src/products/application/change-team-level.js';
import { CreateTeam } from '../../src/products/application/create-team.js';
import type { InProcessEventDispatcher } from '../../src/shared/infrastructure/messaging/in-process-event-dispatcher.js';
import { EVENT_DISPATCHER } from '../../src/shared/infrastructure/messaging/messaging.tokens.js';
import { DIRECTORY_CONNECTION, MONGO_CONNECTION } from '../../src/shared/infrastructure/persistence/persistence.tokens.js';
import { fromBinary, toBinary } from '../../src/shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { UuidV7IdGenerator } from '../../src/shared/infrastructure/uuid-v7-id-generator.js';
import { RefreshTicketCompanyTags } from '../../src/ticketing/application/refresh-ticket-company-tags.js';
import { SingleTenantRequestTenant } from '../../src/shared/infrastructure/tenancy/request-tenant.js';
import type { TenantContext } from '../../src/shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import type { ActorRef } from '../../src/shared/kernel/actor-ref.js';
import type { TenantId } from '../../src/shared/kernel/tenant-id.js';
import { FakeClock, TTL_SAFE_EPOCH } from '../fakes/fake-clock.js';
import { Tenant as TenantAggregate } from '../../src/tenancy/domain/tenant.js';
import type { ReservedTenantSlugs } from '../../src/tenancy/domain/tenant.js';
import type { TenantRepository } from '../../src/tenancy/domain/tenant.repository.js';
import { RESERVED_TENANT_SLUGS, TENANT_REPOSITORY } from '../../src/tenancy/tenancy.tokens.js';
import { createTestApp, uriFor } from './app.js';
import { FILES } from './files.js';
import { FakeCaptionGenerator } from '../fakes/fake-caption-generator.js';
import { helpDeskOf } from './help-desk.js';
import type { TestApp } from './app.js';
import { lazyUsedTokenStore } from './lazy-used-token-store.js';
import { expectOk } from './result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from './tenant.js';
import { addVideo, VIDEO, videoBucket } from './video-bucket.js';

export type Headers = Record<string, string>;

const START = TTL_SAFE_EPOCH;
const STAFF_ISSUER = 'https://accounts.example.test';
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
/** The question of the exams of both tenants: the ids of an exam are its editor's, so two may well have the same. */
export const QUESTION_ID = '00000000-0000-7000-8000-0000000000c1';
/** The collections whose documents belong to a tenant: what `snapshotOf` reads. */
const TENANT_COLLECTIONS = [
  'agent_identity_providers', 'agents', 'api_keys', 'companies', 'contacts', 'counters', 'messages', 'platform_admin_guard', 'products', 'status_catalogs', 'teams',
  'tickets', 'topic_trees', 'tag_catalogs', 'workflows', 'product_groups', 'outbox', 'audit_entries', 'attachments',
  'support_mailboxes', 'mailbox_connection_attempts', 'mailbox_sync', 'email_conversations', 'email_sent_replies', 'email_intake_failures',
  'agent_notifications', 'company_sla_policies', 'company_tags', 'ticket_relations', 'ticket_dependencies', 'common_replies',
  'zendesk_import_connections', 'zendesk_import_setups', 'zendesk_import_runs', 'zendesk_import_items', 'mcp_signing_key_rings', 'mcp_grants',
  'articles', 'article_versions', 'article_editors', 'article_captions', 'article_images', 'article_videos', 'article_readings', 'article_showings', 'courses', 'learning_paths', 'learning_progress', 'exams', 'exam_attempts', 'certificates',
  'knowledge_settings', 'academy_portals', 'portal_returns', 'portal_sessions', 'personal_data_requests', 'report_dashboards',
  'organization_report_dashboards',
] as const;

interface TestKey {
  readonly kid: string;
  readonly privateKey: CryptoKey;
  readonly jwk: JWK;
}
async function makeKey(kid: string): Promise<TestKey> {
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  return { kid, privateKey, jwk: { ...(await exportJWK(publicKey)), kid, alg: 'ES256', use: 'sig' } };
}

/** What one tenant of the world holds, with the credentials of its people. Every id is canonical text. */
export interface Tenant {
  readonly tenantId: TenantId;
  readonly label: 'A' | 'B';
  readonly app: TestApp;
  readonly http: ReturnType<typeof request>;
  readonly productId: string;
  readonly helpDeskId: string;
  readonly specialistsId: string;
  /** A platform admin, PRODUCT_ADMIN of the product and member of its help desk: the most an agent of this tenant can be. */
  readonly bossId: string;
  readonly boss: Headers;
  /** An AGENT of the product, in its help desk. */
  readonly bobId: string;
  readonly apiKeyId: string;
  /** An API key of the product with every scope. */
  readonly service: Headers;
  readonly companyId: string;
  readonly contactId: string;
  readonly ticketId: string;
  readonly messageId: string;
  /** An escalation of the ticket to the specialists (ADR-0055), opened by the boss. */
  readonly escalationId: string;
  /** A second ticket of the same customer, related with the ticket (ADR-0076 §1) by the boss. */
  readonly relatedTicketId: string;
  /** A common reply of the boss to the ticket and its related one (ADR-0076 §3), written and held in its undo window. */
  readonly commonReplyId: string;
  /** A quick reply of the help desk (ADR-0080), written by the boss. */
  readonly cannedResponseId: string;
  /** ADR-0170: a draft of the academy. */
  readonly articleId: string;
  /** An image that draft shows. */
  readonly articleImageId: string;
  readonly articleVideoId: string;
  readonly articleCaptionsId: string;
  /** Announced, and not sent yet. */
  readonly sendingVideoId: string;
  /** ADR-0170 §5 to §7: a published course of the academy, with that article, an exam at its end that its customers are asked for and a certificate for who passes it. */
  readonly courseId: string;
  /** ADR-0177 §3: a published path of the academy, with that course and a certificate for who finishes it. */
  readonly learningPathId: string;
  /** A file of that quick reply (ADR-0080 §7), uploaded by the boss as `canary-<label>.pdf`. */
  readonly cannedResponseAttachmentId: string;
  /** An image of the product's signature (ADR-0087 §5), uploaded by the boss as `canary-<label>-logo.png`. */
  readonly signatureAttachmentId: string;
  /** An image the signature dropped (ADR-0087 §5), detached 60 days ago: what the retention's preview counts from its detachment (ADR-0072 §10). */
  readonly detachedSignatureAttachmentId: string;
  /** An automation rule of the product (ADR-0085), created by the boss with a canary name and note. */
  readonly automationRuleId: string;
  readonly reportDashboardId: string;
  readonly reportCardId: string;
  /** A report dashboard of the organization (ADR-0192 §8), with that same card, left with the one product of the tenant. */
  readonly organizationReportDashboardId: string;
  readonly statusId: string;
  readonly topicId: string;
  /** A product group of the tenant (ADR-0116), with the product as its member and one alias to `topicId`, created by the boss (its TENANT_ADMIN). */
  readonly productGroupId: string;
  readonly aliasId: string;
  /** A component of the organization inside its group (ADR-0173 §3), both seen in the widget of the product group. */
  readonly componentGroupId: string;
  readonly serviceComponentId: string;
  /** An open bulletin, with its first update, and a draft (ADR-0173 §2). */
  readonly bulletinId: string;
  readonly bulletinUpdateId: string;
  readonly bulletinDraftId: string;
  /** A monitoring tool of the organization (ADR-0173 §6), and its key. */
  readonly monitoringConnectionId: string;
  readonly monitoringKey: string;
  /** What somebody asked about their own data (ADR-0191 §1). */
  readonly personalDataRequestId: string;
  /** Another one, to see what there is: its extract is written and its file was asked for. */
  readonly disclosureRequestId: string;
  /** Another one, to freeze the data of its contact (ADR-0191 §5), which nobody has frozen yet. */
  readonly freezeRequestId: string;
  /** Another one, to correct what there is of the same contact. */
  readonly correctionRequestId: string;
  /** Another contact, without tickets, whose data are frozen. */
  readonly frozenContactId: string;
  /** A service of its monitoring (ADR-0173 §7), which affects its component. */
  readonly monitoredServiceId: string;
  /** A tag of the product (ADR-0091): the ticket has it (`tagIds`), and so has its company (a `company_tags` row, and the ticket's read field `companyTagIds`). */
  readonly tagId: string;
  /** An identity provider the tenant configured (ADR-0046), through which nobody signs in. */
  readonly providerId: string;
  /** A support mailbox of the product (ADR-0048 §3), registered and not connected. */
  readonly mailboxId: string;
  readonly refreshToken: string;
  /** The `product-key` and token of the customer who opened the ticket. */
  customer(): Promise<Headers>;
  /** ADR-0116 §2: the `group-key` and a token the product group signed, for the same person. */
  groupCustomer(): Promise<Headers>;
  /** A fresh token of the staff identity provider for the boss's identity (the subject is the tenant's own). */
  subjectToken(): Promise<string>;
  /** Texts of this tenant that no answer of the other tenant may ever carry: its ids and its names. */
  readonly secrets: readonly string[];
}

/** Where tenant B's data lives (ADR-0030 §2): the collections it shares with A, or a database of its own on the same cluster. A is always in the shared one. */
export type WorldLocation = 'SHARED' | 'DATABASE';

/**
 * Two tenants in ONE cluster and one global directory (ADR-0030 §3), each with its own app; B shares A's database or lives in one of its own (`b`). The guards of both apps resolve a credential to its tenant through the
 * directory, so a credential is its tenant's whichever app serves it; only the guardless sign-in routes take the tenant of the app (its `RequestTenant`), which is how
 * a session is opened in B without a production multi-tenant mode. A runs in the default tenant, B in another. Both apps share the signing key of agent tokens, the
 * staff identity provider and the key sets of the customers' products, so a credential of one tenant is VALID everywhere and only the tenancy can refuse it. The dispatchers are stopped (nothing changes behind a test's back).
 * Built once per file (`beforeAll`); call it inside a `describe`.
 */
export function twoTenantWorld(options: { readonly b?: WorldLocation } = {}) {
  const world: { a?: Tenant; b?: Tenant } = {};
  let clock: FakeClock;
  const apps: TestApp[] = [];
  /** The database of its own B lives in, when it has one. */
  let bDatabase: string | undefined;
  /** The data of `tenantId`, wherever it lives: what only tests read raw (B's own database, or the shared one). */
  const dataOf = (app: TestApp, tenantId: TenantId): Connection => {
    const shared = app.app.get<Connection>(MONGO_CONNECTION, { strict: false });
    return bDatabase !== undefined && tenantId === OTHER_TENANT_ID ? shared.useDb(bDatabase, { useCache: true }) : shared;
  };

  const bucket = videoBucket(() => clock.now()); // both organizations keep their videos in the same place, as an installation does
  beforeAll(async () => {
    clock = new FakeClock(START);
    const [staffKey, keyA, keyB] = await Promise.all([makeKey('staff-1'), makeKey('a1'), makeKey('b1')]);
    const jwks = (label: 'A' | 'B'): string => `https://keys.${label.toLowerCase()}.example.com/jwks.json`;
    const keySets: Record<string, JWTVerifyGetKey> = { [jwks('A')]: createLocalJWKSet({ keys: [keyA.jwk] }), [jwks('B')]: createLocalJWKSet({ keys: [keyB.jwk] }) };
    const staffKeys = createLocalJWKSet({ keys: [staffKey.jwk] });
    const provider = { name: 'google', issuer: STAFF_ISSUER, jwksUri: `${STAFF_ISSUER}/jwks`, audience: 'tasuke-agent' } as const;
    const now = (): number => Math.floor(clock.now().getTime() / 1000);

    const boot = async (tenantId: TenantId, uri?: string): Promise<TestApp> => {
      const testApp: TestApp = await createTestApp({
        clock,
        ...(uri !== undefined && { uri }),
        agentAuth: { providers: [provider], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
        externalTokenVerifier: new JoseExternalTokenVerifier(clock, lazyUsedTokenStore(() => testApp), () => staffKeys),
        customerTokenVerifier: new JoseCustomerTokenVerifier(clock, (jwksUri) => keySets[jwksUri] as JWTVerifyGetKey),
        requestTenant: (tenants) => new SingleTenantRequestTenant(tenants, tenantId),
        articleVideos: bucket.config,
        captionGenerator: new FakeCaptionGenerator(), // it never ends, so what each organization asked for stays as it is
      });
      apps.push(testApp);
      await testApp.get<InProcessEventDispatcher>(EVENT_DISPATCHER).stop();
      return testApp;
    };

    const seed = async (label: 'A' | 'B', tenantId: TenantId, app: TestApp, key: TestKey): Promise<Tenant> => {
      const http = request(app.app.getHttpServer());
      const issuer = `https://auth.${label.toLowerCase()}.example.com`;
      const subject = `staff-subject-of-${label}`;
      const groupIssuer = `https://auth.group-${label.toLowerCase()}.example.com`;
      const customerToken = (iss = issuer): Promise<string> =>
        new SignJWT({ iss, aud: 'tasuke-contact', sub: `customer-of-${label}`, email: `canary.${label.toLowerCase()}@customer.example.com`, name: `Canary Customer ${label}`, companyScope: true, iat: now(), exp: now() + 300 })
          .setProtectedHeader({ alg: 'ES256', kid: key.kid })
          .sign(key.privateKey);
      const subjectToken = (): Promise<string> =>
        new SignJWT({ iss: STAFF_ISSUER, aud: 'tasuke-agent', sub: subject, jti: randomUUID(), iat: now(), exp: now() + 60 }).setProtectedHeader({ alg: 'ES256', kid: staffKey.kid }).sign(staffKey.privateKey);
      const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, tenantId)).accessToken}` });

      // The configuration, through the use cases, inside the tenant (what its guards would stamp): an unstored platform admin of the tenant starts it.
      const tenants = app.get<TenantContext>(TENANT_CONTEXT);
      const ids = await tenants.run(tenantId, async () => {
        const root: ActorRef = { type: 'AGENT', tenantId, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
        // The same prefix in both tenants: prefixes are unique per tenant (ADR-0030 §5).
        const { productId } = expectOk(await app.get(CreateProduct).execute({ actor: root, name: `Canary Product ${label}`, prefix: 'IBU', ownerMembership: false, timeZone: 'America/Santiago' })); // root is no stored agent
        const productAdmin: ActorRef = { ...root, tenantAdmin: false, memberships: [{ productId, role: 'PRODUCT_ADMIN' }] };
        expectOk(await app.get(ConfigureCustomerIdentity).execute({ actor: productAdmin, productId, issuer, jwksUri: jwks(label), allowedOrigins: [`https://app.${label.toLowerCase()}.example.com`] }));
        // The seeded «Mesa de ayuda» (ADR-0030) steps aside so the help desk carries a canary name of its own.
        expectOk(await app.get(ChangeTeamLevel).execute({ actor: productAdmin, teamId: await helpDeskOf(app, productId), level: 3 }));
        const helpDeskId = expectOk(await app.get(CreateTeam).execute({ actor: productAdmin, productId, name: `Canary Help Desk ${label}`, level: 1 })).teamId;
        const specialistsId = expectOk(await app.get(CreateTeam).execute({ actor: productAdmin, productId, name: `Canary Specialists ${label}`, level: 2 })).teamId;
        const agent = async (displayName: string, role: 'AGENT' | 'PRODUCT_ADMIN'): Promise<string> => {
          const { agentId } = expectOk(await app.get(RegisterAgent).execute({ actor: root, displayName }));
          expectOk(await app.get(GrantProductRole).execute({ actor: root, agentId, productId, role }));
          expectOk(await app.get(AddTeamMember).execute({ actor: productAdmin, teamId: helpDeskId, agentId }));
          return agentId;
        };
        // The staff provider: the installation's in the default tenant (A, from the environment); B configures its own with the same issuer (ADR-0046, Q2).
        if (tenantId !== TEST_TENANT_ID) await configureProvider(app, tenantId, 'google', STAFF_ISSUER);
        // And one of its own that nobody signs in through: what the other tenant must never see or touch (ADR-0046 §11).
        const providerId = (await configureProvider(app, tenantId, `canary-${label.toLowerCase()}`, `https://sso.${label.toLowerCase()}.example.com`)).id;
        const bossId = await agent(`Canary Boss ${label}`, 'PRODUCT_ADMIN');
        expectOk(await app.get(SetTenantAdmin).execute({ actor: root, agentId: bossId, tenantAdmin: true }));
        expectOk(await app.get(SetPrivacyOfficer).execute({ actor: root, agentId: bossId, privacyOfficer: true }));
        expectOk(await app.get(LinkAgentIdentity).execute({ actor: root, agentId: bossId, provider: 'google', subject }));
        const bobId = await agent(`Canary Bob ${label}`, 'AGENT');
        const created = expectOk(await app.get(CreateApiKey).execute({ actor: root, productId, label: `Canary Key ${label}`, scopes: ['tickets:create', 'tickets:read', 'analytics:read'] }));
        return { productId, helpDeskId, specialistsId, bossId, bobId, apiKeyId: created.apiKeyId, apiKey: created.key, providerId };
      });

      // The rest through the HTTP API of the tenant's own app, as its people would.
      const boss = await tokenOf(ids.bossId);
      const customer = async (): Promise<Headers> => ({ 'product-key': ids.productId, Authorization: `Bearer ${await customerToken()}` });
      const created = async (req: request.Test): Promise<string> => ((await req.expect(201)).body as { id: string }).id;
      const companyId = await created(http.post('/v1/companies').set(boss).send({ name: `Canary Company ${label}` }));
      await http.post(`/v1/companies/${companyId}/domains`).set(boss).send({ domain: `${label.toLowerCase()}-canary.example.com` }).expect(204);
      const statusId = await created(http.post(`/v1/products/${ids.productId}/statuses`).set(boss).send({ name: `Canary Status ${label}`, category: 'OPEN' }));
      const topicId = await created(http.post(`/v1/products/${ids.productId}/topics`).set(boss).send({ name: `Canary Topic ${label}` }));
      const tagId = await created(http.post(`/v1/products/${ids.productId}/tags`).set(boss).send({ name: `Canary Tag ${label}` }));
      const productGroupId = await created(http.post('/v1/product-groups').set(boss).send({ name: `Canary Group ${label}` }));
      await http.post(`/v1/product-groups/${productGroupId}/members`).set(boss).send({ productId: ids.productId }).expect(204);
      const aliasId = await created(http.post(`/v1/product-groups/${productGroupId}/aliases`).set(boss).send({ productId: ids.productId, topicId, label: `Canary Alias ${label}` }));
      await http.put(`/v1/product-groups/${productGroupId}/customer-identity`).set(boss).send({ issuer: groupIssuer, jwksUri: jwks(label) }).expect(204);
      const componentGroupId = await created(
        http.post('/v1/component-groups').set(boss).send({ name: `Canary System ${label}`, visibility: { kind: 'SOME', widgets: [{ kind: 'PRODUCT_GROUP', id: productGroupId }] } }),
      );
      const serviceComponentId = await created(http.post('/v1/service-components').set(boss).send({ name: `Canary Component ${label}`, groupId: componentGroupId }));
      await http.put(`/v1/status-pages/${componentGroupId}/switch`).set(boss).send({ on: true }).expect(204);
      const draftBulletin = (kind: string, audience: object = { kind: 'ALL' }) =>
        created(http.post('/v1/bulletins').set(boss).send({ kind: 'INCIDENT', title: `Canary ${kind} ${label}`, components: [{ componentId: serviceComponentId, impact: 'DOWN' }], audience, startedAt: null, stage: 'INVESTIGATING', text: `Canary Text ${label}` }));
      const bulletinDraftId = await draftBulletin('Sketch', { kind: 'SOME', companyIds: [companyId] });
      const bulletinId = await draftBulletin('Bulletin');
      await http.post(`/v1/bulletins/${bulletinId}/publish`).set(boss).send({ expectedVersion: 1 }).expect(200);
      const monitoring = (await http.post('/v1/monitoring/connections').set(boss).send({ tool: 'GRAFANA', name: `Canary Monitoring ${label}`, serviceLabel: `Canary Label ${label}` }).expect(201)).body as { id: string; key: string };
      await http.post('/v1/monitoring/services').set(boss).send({ names: [`canary-service-${label}`], componentIds: [serviceComponentId] }).expect(204);
      const monitoredServiceId = (await http.get('/v1/monitoring/services').set(boss).expect(200)).body.items[0].id as string;
      const personalDataRequestId = await created(
        http.post('/v1/privacy/requests').set(boss).send({ kind: 'ERASURE', name: `Canary Requester ${label}`, email: `requester@${label.toLowerCase()}-canary.example.com`, askedOn: clock.now().toISOString().slice(0, 10) }),
      );
      const disclosureRequestId = await created(
        http.post('/v1/privacy/requests').set(boss).send({ kind: 'ACCESS', email: `access@${label.toLowerCase()}-canary.example.com`, askedOn: clock.now().toISOString().slice(0, 10), identityCheck: 'OTHER' }),
      );
      await http.put(`/v1/privacy/requests/${disclosureRequestId}/person`).set(boss).send({ contactIds: [], copyAddresses: [`access@${label.toLowerCase()}-canary.example.com`] }).expect(204);
      await http.put(`/v1/privacy/requests/${disclosureRequestId}/extract`).set(boss).send({ text: `Canary Extract ${label}` }).expect(204);
      await http.post(`/v1/privacy/requests/${disclosureRequestId}/file`).set(boss).send({ language: 'en' }).expect(204);
      const bulletinUpdateId = (await http.get(`/v1/bulletins/${bulletinId}`).set(boss).expect(200)).body.updates[0].id as string;
      const groupCustomer = async (): Promise<Headers> => ({ 'group-key': productGroupId, Authorization: `Bearer ${await customerToken(groupIssuer)}` });
      await http.put(`/v1/me/bulletins/${bulletinId}/affected`).set(await groupCustomer()).expect(204);
      const ticketId = await created(http.post('/v1/tickets').set(await customer()).send({ subject: `Canary Subject ${label}`, body: `Canary body of ${label}` }));
      // The tag on the ticket and on its company, read field included (the dispatchers are stopped: its refresh runs here), so that a filter or a list that ignores the tenant finds them.
      await http.post(`/v1/tickets/${ticketId}/tags`).set(boss).send({ add: [tagId], remove: [] }).expect(200);
      await http.put(`/v1/tickets/${ticketId}/bulletin`).set(boss).send({ bulletinId }).expect(204);
      await http.put(`/v1/tickets/${ticketId}/customer-company`).set(boss).send({ companyId }).expect(204);
      await http.put(`/v1/products/${ids.productId}/company-tags/${companyId}`).set(boss).send({ tagIds: [tagId] }).expect(200);
      await tenants.run(tenantId, () => app.get(RefreshTicketCompanyTags).ofTicket(ticketId));
      const escalated = await http.post(`/v1/tickets/${ticketId}/escalations`).set(boss).send({ teamId: ids.specialistsId, reason: `Canary reason ${label}`, summary: `Canary summary ${label}` }).expect(201);
      const escalationId = (escalated.body as { escalationId: string }).escalationId;
      const relatedTicketId = await created(http.post('/v1/tickets').set(await customer()).send({ subject: `Canary Related Subject ${label}`, body: `Canary related body of ${label}` }));
      await http.post(`/v1/tickets/${ticketId}/related-tickets`).set(boss).send({ relatedTicketId }).expect(200);
      const commonReplyId = await created(
        http.post('/v1/common-replies').set(boss).send({ group: { kind: 'RELATED', ticketId }, ticketIds: [ticketId, relatedTicketId], body: `Canary common reply of ${label}` }),
      );
      // Its replies are written now, not by the poller in the middle of a probe: the tenant's data stays as it is while the probes run.
      await app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER).runDue();
      const cannedResponseId = await created(
        http.post('/v1/canned-responses').set(boss).send({ productId: ids.productId, scope: 'TEAM', teamId: ids.helpDeskId, usage: 'ANY', title: `Canary Quick Reply ${label}`, text: `Canary quick reply text of ${label}` }),
      );
      const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#3355aa' } }).png().toBuffer();
      const articleImageId = await created(http.post(`/v1/knowledge/products/${ids.productId}/images`).set(boss).attach('file', image, 'image.png'));
      const articleVideoId = await addVideo((path) => http.post(path).set(boss), ids.productId);
      const sendingVideoId = await created(http.post(`/v1/knowledge/products/${ids.productId}/videos`).set(boss).send(VIDEO));
      const articleText = `Canary article text of ${label}\n\n![Image](attachment:${articleImageId})`;
      const articleCaptionsId = await created(http.post(`/v1/knowledge/products/${ids.productId}/videos/${articleVideoId}/captions`).set(boss).send({ cues: [{ start: 0, end: 1000, text: `Canary caption of ${label}` }] }));
      const video = { id: articleVideoId, coverId: null };
      const articleId = await created(
        http.post('/v1/knowledge/articles').set(boss).send({ productId: ids.productId, title: `Canary Article ${label}`, summary: `Canary article summary of ${label}`, text: articleText, topicIds: [topicId], language: 'es', video, captions: articleCaptionsId }),
      );
      await http.post(`/v1/knowledge/products/${ids.productId}/videos/${articleVideoId}/caption-generation`).set(boss).send({ language: 'es' }).expect(202);
      // ADR-0170 §2, §4: its customers read the article, and its widget offers it, so a refusal is of the tenant and neither of a draft nor of the setting.
      await http.post(`/v1/knowledge/articles/${articleId}/publish`).set(boss).send({ expectedVersion: 1 }).expect(200);
      const courseId = await created(http.post('/v1/knowledge/courses').set(boss).send({ productId: ids.productId, title: `Canary Course ${label}`, description: `Canary course description of ${label}`, articleIds: [articleId], certificate: true }));
      await http.post(`/v1/knowledge/courses/${courseId}/publish`).set(boss).send({ expectedVersion: 1 }).expect(200);
      const learningPathId = await created(http.post('/v1/knowledge/learning-paths').set(boss).send({ productId: ids.productId, title: `Canary Path ${label}`, description: `Canary path description of ${label}`, courseIds: [courseId], certificate: true }));
      await http.post(`/v1/knowledge/learning-paths/${learningPathId}/publish`).set(boss).send({ expectedVersion: 1 }).expect(200);
      const question = { id: QUESTION_ID, kind: 'TRUE_FALSE', text: `Canary question of ${label}`, options: [], answer: true, reviewArticleId: articleId };
      await http.put(`/v1/knowledge/exams/course/${courseId}`).set(boss).send({ expectedVersion: 0, enabled: true, passMark: 80, attemptsPerDay: 3, shuffled: false, certificate: false, questions: [question] }).expect(200);
      await http.patch(`/v1/knowledge/products/${ids.productId}/settings`).set(boss).send({ suggestsArticles: true, sharesCertificates: true, showsCompanyProgress: true, academyName: `Canary academy ${label}`, academyUrl: `https://canary-${label.toLowerCase()}.example.com/academy` }).expect(204);
      for (const owner of [`products/${ids.productId}`, `product-groups/${productGroupId}`]) await http.patch(`/v1/knowledge/${owner}/portal`).set(boss).send({ accountName: `Canary account ${label}` }).expect(204);
      const cannedResponseAttachmentId = await created(http.post(`/v1/canned-responses/${cannedResponseId}/attachments`).set(boss).attach('file', FILES.pdf, `canary-${label.toLowerCase()}.pdf`));
      const signatureAttachmentId = await created(http.post(`/v1/products/${ids.productId}/reply-settings/signature-attachments`).set(boss).attach('file', FILES.png, `canary-${label.toLowerCase()}-logo.png`));
      const detachedSignatureAttachmentId = await created(http.post(`/v1/products/${ids.productId}/reply-settings/signature-attachments`).set(boss).attach('file', FILES.png, `canary-${label.toLowerCase()}-old-logo.png`));
      await http.delete(`/v1/products/${ids.productId}/reply-settings/signature-attachments/${detachedSignatureAttachmentId}`).set(boss).expect(204);
      const automationRuleId = await created(
        http.post(`/v1/products/${ids.productId}/automation-rules`).set(boss).send({
          name: `Canary Rule ${label}`,
          trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
          conditions: { all: [], any: [] },
          actions: [{ type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: `Canary rule note of ${label}` } }],
          stopProcessing: false,
        }),
      );
      const card = { title: `Canary Card ${label}`, measure: 'TICKETS_CREATED', hours: null, groupings: [], filters: [], shape: 'FIGURE', place: { x: 0, y: 0, w: 12, h: 8 } };
      const dashboards = `/v1/products/${ids.productId}/report-dashboards`;
      const reportDashboardId = await created(http.post(dashboards).set(boss).send({ name: `Canary Dashboard ${label}`, periodDays: 30, minimumRole: 'AGENT', cards: [card] }));
      const { cards } = (await http.get(`${dashboards}/${reportDashboardId}`).set(boss).expect(200)).body as { cards: { id: string }[] };
      const reportCardId = cards[0]?.id as string;
      const mailboxId = await created(http.post('/v1/mailboxes').set(boss).send({ address: `canary-${label.toLowerCase()}@mail.example.com`, productId: ids.productId }));
      const connection = dataOf(app, tenantId);
      const dashboard = await connection.collection('report_dashboards').findOne({ _id: toBinary(reportDashboardId) });
      if (dashboard === null) throw new Error(`the world of tenant ${label} did not store its report dashboard`);
      const definitions = Object.fromEntries(Object.entries(dashboard).filter(([key]) => key !== 'productId'));
      const organizationReportDashboardId = new UuidV7IdGenerator().next();
      await connection.collection('organization_report_dashboards').insertOne({ ...definitions, _id: toBinary(organizationReportDashboardId) as never, productIds: [toBinary(ids.productId)] });
      // A connection attempt of the boss, open (ADR-0048 §2): its state is `state-of-<label>`, so a probe can present it from the other organization.
      await connection.collection('mailbox_connection_attempts').insertOne({
        _id: createHash('sha256').update(`state-of-${label.toLowerCase()}`).digest('hex') as never, tenantId: toBinary(tenantId), mailboxId: toBinary(mailboxId), agentId: toBinary(ids.bossId),
        codeVerifier: 'sealed-verifier-of-the-attempt', createdAt: clock.now(), expiresAt: new Date(clock.now().getTime() + 3_600_000), consumedAt: null,
      });
      // Past the preview's 30 days and short of the 90 a probe of A saves, so no purge ever takes it. A forgery of time, since the clock is shared by both tenants.
      const detached = await connection.collection('product_signature_attachments').updateOne({ _id: toBinary(detachedSignatureAttachmentId) }, { $set: { detachedAt: new Date(clock.now().getTime() - 60 * 86_400_000) } });
      if (detached.matchedCount !== 1) throw new Error(`the world of tenant ${label} did not store its detached signature image`);
      const contact = await connection.collection('contacts').findOne({ tenantId: toBinary(tenantId) });
      const message = await connection.collection('messages').findOne({ ticketId: toBinary(ticketId) });
      if (contact === null || message === null) throw new Error(`the world of tenant ${label} has no contact or message`);
      const session = (await http.post('/v1/auth/sessions').send({ subjectToken: await subjectToken() }).expect(201)).body as { refreshToken: string };
      const contactId = fromBinary(contact._id as unknown as Binary);
      const messageId = fromBinary(message._id as unknown as Binary);
      const askedFor = async (kind: 'RESTRICTION' | 'RECTIFICATION'): Promise<string> => {
        const requestId = await created(http.post('/v1/privacy/requests').set(boss).send({ kind, email: `${kind.toLowerCase()}@${label.toLowerCase()}-canary.example.com`, askedOn: clock.now().toISOString().slice(0, 10), identityCheck: 'OTHER' }));
        await http.put(`/v1/privacy/requests/${requestId}/person`).set(boss).send({ contactIds: [contactId], copyAddresses: [] }).expect(204);
        return requestId;
      };
      const [freezeRequestId, correctionRequestId] = [await askedFor('RESTRICTION'), await askedFor('RECTIFICATION')];
      const frozenContactId = new UuidV7IdGenerator().next();
      await connection.collection('contacts').insertOne({
        _id: toBinary(frozenContactId) as never, tenantId: toBinary(tenantId), companyId: toBinary(companyId), identities: [], groupIdentities: [], knownInProductIds: [], version: 1, frozenAt: clock.now(),
        pii: { email: `frozen@${label.toLowerCase()}-canary.example.com`, displayName: `Canary Frozen ${label}`, nameTokens: [], bouncedEmail: null, emailDomain: null },
      });
      return {
        tenantId,
        label,
        app,
        http,
        ...ids,
        boss,
        service: { [API_KEY_HEADER]: ids.apiKey },
        companyId,
        contactId,
        ticketId,
        messageId,
        escalationId,
        relatedTicketId,
        commonReplyId,
        cannedResponseId,
        articleId,
        articleImageId,
        articleVideoId,
        articleCaptionsId,
        sendingVideoId,
        courseId,
        learningPathId,
        cannedResponseAttachmentId,
        signatureAttachmentId,
        detachedSignatureAttachmentId,
        automationRuleId,
        reportDashboardId,
        reportCardId,
        organizationReportDashboardId,
        statusId,
        topicId,
        productGroupId,
        aliasId,
        componentGroupId,
        serviceComponentId,
        bulletinId,
        bulletinUpdateId,
        bulletinDraftId,
        monitoringConnectionId: monitoring.id,
        monitoringKey: monitoring.key,
        monitoredServiceId,
        personalDataRequestId,
        disclosureRequestId,
        freezeRequestId,
        correctionRequestId,
        frozenContactId,
        tagId,
        providerId: ids.providerId,
        mailboxId,
        refreshToken: session.refreshToken,
        customer,
        groupCustomer,
        subjectToken,
        secrets: [
          ids.productId, ids.helpDeskId, ids.specialistsId, ids.bossId, ids.bobId, ids.apiKeyId, ids.providerId, `Staff of canary-${label.toLowerCase()}`, mailboxId, `canary-${label.toLowerCase()}@mail.example.com`, companyId, contactId, ticketId, messageId, escalationId, statusId, topicId, tagId,
          relatedTicketId, commonReplyId, articleId, articleImageId, articleVideoId, articleCaptionsId, sendingVideoId, `Canary caption of ${label}`, `Canary Article ${label}`, `Canary article summary of ${label}`, `Canary article text of ${label}`, courseId, `Canary Course ${label}`, learningPathId, `Canary Path ${label}`, `Canary path description of ${label}`, `Canary course description of ${label}`, `Canary question of ${label}`, cannedResponseId, cannedResponseAttachmentId, signatureAttachmentId, `canary-${label.toLowerCase()}-logo.png`, detachedSignatureAttachmentId, `canary-${label.toLowerCase()}-old-logo.png`, automationRuleId, `Canary Rule ${label}`, `Canary rule note of ${label}`, `canary-${label.toLowerCase()}.pdf`, `Canary Quick Reply ${label}`, `Canary quick reply text of ${label}`, `Canary Related Subject ${label}`, `Canary related body of ${label}`, `Canary common reply of ${label}`,
          personalDataRequestId, disclosureRequestId, freezeRequestId, correctionRequestId, frozenContactId, `restriction@${label.toLowerCase()}-canary.example.com`, `rectification@${label.toLowerCase()}-canary.example.com`, `frozen@${label.toLowerCase()}-canary.example.com`, `Canary Frozen ${label}`, `access@${label.toLowerCase()}-canary.example.com`, `Canary Extract ${label}`, `Canary Requester ${label}`, `requester@${label.toLowerCase()}-canary.example.com`,
          `Canary reason ${label}`, `Canary summary ${label}`, reportDashboardId, reportCardId, organizationReportDashboardId, `Canary Dashboard ${label}`, `Canary Card ${label}`,
          `Canary Product ${label}`, `Canary Help Desk ${label}`, `Canary Boss ${label}`, `Canary Bob ${label}`, `Canary Company ${label}`, `Canary Status ${label}`,
          `Canary Topic ${label}`, `Canary Tag ${label}`, productGroupId, aliasId, `Canary Group ${label}`, `Canary Alias ${label}`, componentGroupId, serviceComponentId, `Canary System ${label}`, `Canary Component ${label}`, bulletinId, bulletinUpdateId, bulletinDraftId, `Canary Sketch ${label}`, `Canary Bulletin ${label}`, `Canary Text ${label}`, monitoring.id, monitoring.key, `Canary Monitoring ${label}`, `Canary Label ${label}`, monitoredServiceId, `canary-service-${label}`, `Canary Subject ${label}`, `Canary body of ${label}`, `Canary Customer ${label}`, `canary.${label.toLowerCase()}@customer.example.com`,
        ],
      };
    };

    const appA = await boot(TEST_TENANT_ID);
    const appB = await boot(OTHER_TENANT_ID, uriFor(appA.dbName)); // the same database as A, and so the same global directory
    // A is the default tenant, which the boot seeds; B is created as the operator would (S10), so the directory holds both (ADR-0030 §3), with where B lives (§2).
    bDatabase = options.b === 'DATABASE' ? `${appA.dbName}_b` : undefined;
    const tenantB = expectOk(
      TenantAggregate.create({ id: OTHER_TENANT_ID, slug: 'tenant-b', name: 'Canary Organization B', ...(bDatabase !== undefined && { database: bDatabase }) }, appB.get<ReservedTenantSlugs>(RESERVED_TENANT_SLUGS)),
    );
    expectOk(await appB.get<TenantRepository>(TENANT_REPOSITORY).save(tenantB));
    world.a = await seed('A', TEST_TENANT_ID, appA, keyA);
    world.b = await seed('B', OTHER_TENANT_ID, appB, keyB);
  });
  afterAll(async () => {
    const [first] = apps;
    if (bDatabase !== undefined && first !== undefined) await dataOf(first, OTHER_TENANT_ID).dropDatabase(); // B's own database: no app drops it
    for (const app of apps.reverse()) await app.close(); // B first: A drops the shared database
  });

  const tenant = (which: 'a' | 'b'): Tenant => {
    const found = world[which];
    if (found === undefined) throw new Error('the two-tenant world is not built yet');
    return found;
  };

  return {
    get a(): Tenant {
      return tenant('a');
    },
    get b(): Tenant {
      return tenant('b');
    },
    get clock(): FakeClock {
      return clock;
    },
    /**
     * Every document of `tenantId`, collection by collection, in the shared database AND in B's own (a document misplaced in either counts): equal before and
     * after a request means the request changed nothing of that tenant.
     */
    async snapshotOf(tenantId: TenantId): Promise<Record<string, unknown[]>> {
      const app = tenant('a').app;
      const databases = [...new Set([dataOf(app, TEST_TENANT_ID), dataOf(app, OTHER_TENANT_ID)])];
      const entries = await Promise.all(
        TENANT_COLLECTIONS.map(async (name) => {
          const found = await Promise.all(databases.map((db) => db.collection(name).find({ tenantId: toBinary(tenantId) }).sort({ _id: 1 }).toArray()));
          return [name, found.flatMap((docs, index) => docs.map((doc) => ({ database: index, ...doc })))] as const;
        }),
      );
      // The tenant's panel sessions live in the directory database (ADR-0030 §3).
      const sessions = await tenant('a').app.get<Connection>(DIRECTORY_CONNECTION).collection('agent_sessions').find({ tenantId: toBinary(tenantId) }).sort({ _id: 1 }).toArray();
      return { ...Object.fromEntries(entries), agent_sessions: sessions };
    },
    /** The raw connection of the shared database: only tests forge documents with it. */
    connection: (): Connection => tenant('a').app.get<Connection>(MONGO_CONNECTION),
    /** The raw connection of the database the data of a tenant lives in (B's own one, when it has one): only tests read or forge documents with it. */
    dataOf: (which: 'a' | 'b'): Connection => dataOf(tenant('a').app, tenant(which).tenantId),
    /** The shared global directory (ADR-0030 §3): the tenants, the keys of each and the panel sessions. */
    directory: (): Connection => tenant('a').app.get<Connection>(DIRECTORY_CONNECTION),
    tokenOf: async (which: 'a' | 'b', agentId: string): Promise<Headers> => ({
      Authorization: `Bearer ${(await tenant(which).app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, tenant(which).tenantId)).accessToken}`,
    }),
  };
}
