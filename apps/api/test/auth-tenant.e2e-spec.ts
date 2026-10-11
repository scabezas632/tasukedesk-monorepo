import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { accessTokenSchema, agentSessionSchema, problemDetailsSchema } from '@tasuke/contracts';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { CryptoKey } from 'jose';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { JoseExternalTokenVerifier } from '../src/identity/infrastructure/jose-external-token.verifier.js';
import { DIRECTORY_COLLECTIONS } from '../src/shared/infrastructure/directory/directory.schema.js';
import type { InProcessEventDispatcher } from '../src/shared/infrastructure/messaging/in-process-event-dispatcher.js';
import { EVENT_DISPATCHER } from '../src/shared/infrastructure/messaging/messaging.tokens.js';
import { DIRECTORY_CONNECTION, MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { fromBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { DEFAULT_TENANT_ID } from '../src/shared/infrastructure/tenancy/default-tenant.js';
import { SingleTenantRequestTenant } from '../src/shared/infrastructure/tenancy/request-tenant.js';
import { TenantContext } from '../src/shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import type { TenantId } from '../src/shared/kernel/tenant-id.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { clearDirectory } from './support/directory.js';
import { Tenant } from '../src/tenancy/domain/tenant.js';
import type { ReservedTenantSlugs } from '../src/tenancy/domain/tenant.js';
import type { TenantRepository } from '../src/tenancy/domain/tenant.repository.js';
import { RESERVED_TENANT_SLUGS, TENANT_REPOSITORY } from '../src/tenancy/tenancy.tokens.js';
import { createTestApp } from './support/app.js';
import type { TestApp, TestAppOptions } from './support/app.js';
import { lazyUsedTokenStore } from './support/lazy-used-token-store.js';
import { configureProvider } from './support/identity-providers.js';
import type { AgentIdentityProviderRepository } from '../src/identity/domain/agent-identity-provider.repository.js';
import { AGENT_IDENTITY_PROVIDER_REPOSITORY } from '../src/identity/identity.tokens.js';
import type { DomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { DOMAIN_CONTEXT_FACTORY } from '../src/shared/shared.tokens.js';
import { expectOk } from './support/result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from './support/tenant.js';

const ISSUER = 'https://accounts.example.test';
const SUBJECT = 'external-subject-must-never-leak';
const admin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const START = TTL_SAFE_EPOCH;

/**
 * The app of the guardless routes of `/v1/auth` with a real identity provider over local keys, the dispatcher driven by hand, and the `RequestTenant` of the test
 * (left out: the one of single mode). Call it inside a `describe`: it registers the hooks.
 */
function authWorld(requestTenant?: TestAppOptions['requestTenant'], tenantId: TenantId = TEST_TENANT_ID) {
  let testApp: TestApp;
  let clock: FakeClock;
  let idpKey: CryptoKey;
  let http: ReturnType<typeof request>;
  let dispatcher: InProcessEventDispatcher;
  const lines: string[] = [];

  beforeAll(async () => {
    clock = new FakeClock(START);
    const pair = await generateKeyPair('ES256');
    idpKey = pair.privateKey;
    const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'idp-1', alg: 'ES256', use: 'sig' }] });
    const provider = { name: 'google', issuer: ISSUER, jwksUri: `${ISSUER}/jwks`, audience: 'tasuke-agent' } as const;
    testApp = await createTestApp({
      clock,
      ids: new FakeIdGenerator(),
      agentAuth: { providers: [provider], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
      externalTokenVerifier: new JoseExternalTokenVerifier(clock, lazyUsedTokenStore(() => testApp), () => jwks),
      ...(requestTenant !== undefined && { requestTenant }),
    });
    http = request(testApp.app.getHttpServer());
    // A tenant other than the default one exists in the directory, as the operator would create it (S10): its data has a location (ADR-0030 §2).
    if (tenantId !== DEFAULT_TENANT_ID) {
      const other = expectOk(Tenant.create({ id: tenantId, slug: 'tenant-other', name: 'Other Organization' }, testApp.get<ReservedTenantSlugs>(RESERVED_TENANT_SLUGS)));
      expectOk(await testApp.get<TenantRepository>(TENANT_REPOSITORY).save(other));
      await configureProvider(testApp, tenantId, 'google', ISSUER); // its own provider (ADR-0046): the environment's belong to the default tenant
    }
    dispatcher = testApp.get<InProcessEventDispatcher>(EVENT_DISPATCHER);
    await dispatcher.stop(); // driven by hand: deterministic
  });
  afterAll(async () => {
    await testApp.close();
  });
  beforeEach(async () => {
    await Promise.all(['agents', 'outbox', 'inbox', 'audit_entries'].map((name) => connection().collection(name).deleteMany({})));
    await clearDirectory(testApp); // the identities of the agents just deleted (ADR-0030 §3)
    await Promise.all([DIRECTORY_COLLECTIONS.agentSessions, 'agent_used_tokens'].map((name) => directory().collection(name).deleteMany({}))); // the directory database (ADR-0030 §3)
    // The agent lives in the tenant the requests are stamped with (ADR-0030: agents are tenant-scoped), so it is registered inside it.
    await testApp.get<TenantContext>(TENANT_CONTEXT).run(tenantId, async () => {
      const actor = { ...admin, tenantId };
      const { agentId } = expectOk(await testApp.get(RegisterAgent).execute({ actor, displayName: 'Ada Lovelace' }));
      expectOk(await testApp.get(LinkAgentIdentity).execute({ actor, agentId, provider: 'google', subject: SUBJECT }));
    });
    lines.length = 0;
    const record = (message: unknown): void => void lines.push(String(message));
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) vi.spyOn(Logger.prototype, level).mockImplementation(record);
    clock.advance({ seconds: 3_600 });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const connection = (): Connection => testApp.get<Connection>(MONGO_CONNECTION);
  const directory = (): Connection => testApp.get<Connection>(DIRECTORY_CONNECTION);
  const externalToken = (): Promise<string> => {
    const now = Math.floor(clock.now().getTime() / 1000);
    return new SignJWT({ iss: ISSUER, aud: 'tasuke-agent', sub: SUBJECT, jti: randomUUID(), iat: now, exp: now + 60 }).setProtectedHeader({ alg: 'ES256', kid: 'idp-1' }).sign(idpKey);
  };

  return {
    get http() {
      return http;
    },
    get app() {
      return testApp;
    },
    get clock() {
      return clock;
    },
    lines,
    connection,
    directory,
    externalToken,
    /** The tenants of the outbox rows of one event type (and reason, for a revocation), and of their audit entries once delivered. */
    async tenantsOf(type: string, reason?: string): Promise<{ outbox: string[]; audit: string[] }> {
      await dispatcher.drain();
      const filter = { type, ...(reason !== undefined && { 'payload.reason': reason }) };
      const rows = await connection().collection('outbox').find(filter).toArray();
      const entries = await connection().collection('audit_entries').find({ eventType: type, aggregateId: { $in: rows.map((row) => row['aggregateId'] as unknown) } }).toArray();
      const tenant = (doc: Record<string, unknown>): string => fromBinary(doc['tenantId'] as Binary);
      return { outbox: rows.map(tenant), audit: entries.map(tenant) };
    },
  };
}

/**
 * ADR-0030 on the routes no guard authenticates (the token or the refresh token in the body is the credential): `AuthController` stamps the tenant of the request
 * itself, and that tenant is the one every event the route causes is recorded in, through the outbox to the audit trail.
 */
describe('the tenant of the guardless auth routes: /v1/auth (ADR-0030)', () => {
  describe.each<[string, TestAppOptions['requestTenant'], TenantId]>([
    ['single mode: the default tenant', undefined, DEFAULT_TENANT_ID],
    // Not the default tenant: proves the route records what the RequestTenant stamped, not a default it picked by itself.
    ['the tenant the RequestTenant stamps, when it is not the default one', (tenants) => new SingleTenantRequestTenant(tenants, OTHER_TENANT_ID), OTHER_TENANT_ID],
  ])('%s', (_, requestTenant, expected) => {
    const w = authWorld(requestTenant, expected);
    const opened = async (): Promise<{ refreshToken: string }> => agentSessionSchema.parse((await w.http.post('/v1/auth/sessions').send({ subjectToken: await w.externalToken() }).expect(201)).body);

    it('POST /v1/auth/exchange records the token exchange in it', async () => {
      accessTokenSchema.parse((await w.http.post('/v1/auth/exchange').send({ subjectToken: await w.externalToken() }).expect(200)).body);
      expect(await w.tenantsOf('identity.token-exchanged')).toEqual({ outbox: [expected], audit: [expected] });
    });

    it('POST /v1/auth/sessions records the start of the session in it', async () => {
      await opened();
      expect(await w.tenantsOf('identity.agent-session-started')).toEqual({ outbox: [expected], audit: [expected] });
    });

    it('POST /v1/auth/sessions/refresh records in it the revocation that a reused refresh token causes', async () => {
      const first = await opened();
      await w.http.post('/v1/auth/sessions/refresh').send({ refreshToken: first.refreshToken }).expect(200);
      w.clock.advance({ seconds: 31 }); // past the grace window of the retired token: presenting it again is reuse
      await w.http.post('/v1/auth/sessions/refresh').send({ refreshToken: first.refreshToken }).expect(401);
      expect(await w.tenantsOf('identity.agent-session-revoked', 'REUSE_DETECTED')).toEqual({ outbox: [expected], audit: [expected] });
    });

    it('POST /v1/auth/sessions/revocation records the logout in it', async () => {
      const { refreshToken } = await opened();
      await w.http.post('/v1/auth/sessions/revocation').send({ refreshToken }).expect(204);
      expect(await w.tenantsOf('identity.agent-session-revoked', 'LOGOUT')).toEqual({ outbox: [expected], audit: [expected] });
    });
  });

  // ADR-0046 §8: until the panel's subdomain names it, the body of a sign-in may name its organization by slug; single mode signs in to the default one without it.
  describe('the organization a sign-in names by its slug (single mode)', () => {
    const w = authWorld(undefined, OTHER_TENANT_ID); // the agent and the organization's own provider live in the other tenant, slug `tenant-other`
    const problemOf = async (path: string, body: object): Promise<unknown> => {
      const res = await w.http.post(path).send(body).expect(401);
      return problemDetailsSchema.parse(res.body);
    };

    it.each([
      ['/v1/auth/exchange', 'identity.token-exchanged', 200],
      ['/v1/auth/sessions', 'identity.agent-session-started', 201],
    ] as const)('POST %s signs in to the organization it names', async (path, event, status) => {
      await w.http.post(path).send({ subjectToken: await w.externalToken(), tenant: 'tenant-other' }).expect(status);
      expect(await w.tenantsOf(event)).toEqual({ outbox: [OTHER_TENANT_ID], audit: [OTHER_TENANT_ID] });
    });

    it('signs in to the default organization without a slug, where this agent does not exist: the generic 401', async () => {
      await w.http.post('/v1/auth/exchange').send({ subjectToken: await w.externalToken() }).expect(401);
    });

    it('answers a slug no organization has with the generic 401 of any failed sign-in, says why only in the log, and leaves the token unspent', async () => {
      const token = await w.externalToken();
      const unknown = await problemOf('/v1/auth/exchange', { subjectToken: token, tenant: 'globex' });
      const bad = await problemOf('/v1/auth/exchange', { subjectToken: 'not.a.token', tenant: 'tenant-other' });
      const strip = (problem: unknown): unknown => ({ ...(problem as Record<string, unknown>), traceId: undefined });
      expect(strip(unknown)).toEqual(strip(bad)); // nothing tells an unknown organization from a bad token
      expect(JSON.stringify(unknown)).not.toContain('globex');
      expect(w.lines).toContain('token_exchange_failed reason=UNKNOWN_TENANT');
      expect(await problemOf('/v1/auth/sessions', { subjectToken: token, tenant: 'globex' })).toMatchObject({ code: 'AUTHENTICATION_FAILED' });
      await w.http.post('/v1/auth/exchange').send({ subjectToken: token, tenant: 'tenant-other' }).expect(200); // the token was never verified, so never spent
      expect(await w.tenantsOf('identity.token-exchanged')).toEqual({ outbox: [OTHER_TENANT_ID], audit: [OTHER_TENANT_ID] });
    });

    it('answers the generic 401 in an organization without an enabled provider (ADR-0046 §14)', async () => {
      const repository = w.app.get<AgentIdentityProviderRepository>(AGENT_IDENTITY_PROVIDER_REPOSITORY);
      const setProviderEnabled = async (enabled: boolean): Promise<void> =>
        w.app.get<TenantContext>(TENANT_CONTEXT).run(OTHER_TENANT_ID, async () => {
          const ctx = w.app.get<DomainContextFactory>(DOMAIN_CONTEXT_FACTORY).create({ actor: { ...admin, tenantId: OTHER_TENANT_ID } });
          const provider = (await repository.findBySlug('google')).unwrap();
          expectOk(enabled ? provider.enable(ctx) : provider.disable(ctx));
          expectOk(await repository.save(provider));
        });
      await setProviderEnabled(false);
      try {
        await problemOf('/v1/auth/exchange', { subjectToken: await w.externalToken(), tenant: 'tenant-other' });
        expect(w.lines).toContain('token_exchange_failed reason=UNKNOWN_ISSUER');
      } finally {
        await setProviderEnabled(true);
      }
    });
  });

  // F83a: `default` is a reserved slug (S9). In single mode the default organization is reached only by naming none, never by its slug, so a sign-in that names
  // it is the generic 401 of an unknown organization even though the agent lives there.
  describe('the slug of the default organization (single mode)', () => {
    const w = authWorld(undefined, DEFAULT_TENANT_ID);
    const strip = (res: request.Response): unknown => ({ ...problemDetailsSchema.parse(res.body), traceId: undefined });

    it.each([
      ['/v1/auth/exchange', 'token_exchange', 200],
      ['/v1/auth/sessions', 'session_open', 201],
    ] as const)('POST %s that names `default` is the generic 401, says why only in the log, and leaves the token unspent', async (path, door, status) => {
      const token = await w.externalToken();
      const named = await w.http.post(path).send({ subjectToken: token, tenant: 'default' }).expect(401);
      expect(named.headers['content-type']).toMatch(/^application\/problem\+json/);
      const bad = await w.http.post(path).send({ subjectToken: 'not.a.token' }).expect(401);
      expect(strip(named)).toEqual(strip(bad)); // nothing tells the reserved slug from a bad token
      expect(w.lines).toContain(`${door}_failed reason=UNKNOWN_TENANT`);
      expect(w.lines.some((line) => line.includes('default'))).toBe(false); // the slug is the caller's text: never logged
      await w.http.post(path).send({ subjectToken: token }).expect(status); // without a slug, the same token signs in to the default organization
    });
  });

  /**
   * The stamp fails closed (`TenantContextError`: a bug, never input), here because the context it writes was never opened by a request. The route answers the
   * generic 500 of every unexpected fault as Problem Details (ADR-0014), says nothing about the tenancy or the credential, and runs no use case.
   */
  describe('when the tenant of the request cannot be stamped', () => {
    const w = authWorld(() => new SingleTenantRequestTenant(new TenantContext()));
    const refreshToken = `tsr_${randomBytes(32).toString('base64url')}`;

    it.each<[string, () => Promise<Record<string, string>>]>([
      ['/v1/auth/exchange', async () => ({ subjectToken: await w.externalToken() })],
      ['/v1/auth/sessions', async () => ({ subjectToken: await w.externalToken() })],
      ['/v1/auth/sessions/refresh', () => Promise.resolve({ refreshToken })],
      ['/v1/auth/sessions/revocation', () => Promise.resolve({ refreshToken })],
    ])('POST %s answers a 500 Problem Details and records nothing', async (path, body) => {
      const sent = await body();
      const res = await w.http.post(path).send(sent).expect(500);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(problemDetailsSchema.parse(res.body)).toMatchObject({ type: 'about:blank', title: 'Internal Server Error', status: 500, instance: path });
      expect(JSON.stringify(res.body)).not.toMatch(new RegExp(`tenant|${Object.values(sent).join('|')}`, 'i'));
      expect(w.lines.some((line) => line.startsWith('request_failed status=500') && line.includes('error=TenantContextError'))).toBe(true);
      expect(await w.directory().collection(DIRECTORY_COLLECTIONS.agentSessions).countDocuments()).toBe(0);
      expect(await w.connection().collection('outbox').countDocuments({ type: /^identity\.(token-exchanged|agent-session)/ })).toBe(0);
    });
  });
});
