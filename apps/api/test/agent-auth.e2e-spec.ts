import { createPrivateKey, generateKeyPairSync, randomUUID } from 'node:crypto';
import { Controller, Get, Logger, UseGuards } from '@nestjs/common';
import { problemDetailsSchema, validationProblemDetailsSchema } from '@tasuke/contracts';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { CryptoKey } from 'jose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUDIT_ENTRY_REPOSITORY } from '../src/audit/audit.tokens.js';
import type { AuditEntryRepository } from '../src/audit/domain/audit-entry.repository.js';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { DeactivateAgent } from '../src/identity/application/deactivate-agent.js';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { IdentityModule } from '../src/identity/identity.module.js';
import { AddTeamMember } from '../src/products/application/add-team-member.js';
import { CreateProduct } from '../src/products/application/create-product.js';
import { RemoveTeamMember } from '../src/products/application/remove-team-member.js';
import { AgentAuthGuard, CurrentActor } from '../src/identity/infrastructure/http/agent-auth.guard.js';
import { JoseExternalTokenVerifier } from '../src/identity/infrastructure/jose-external-token.verifier.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { Connection } from 'mongoose';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { helpDeskOf } from './support/help-desk.js';
import { lazyUsedTokenStore } from './support/lazy-used-token-store.js';
import { clearDirectory } from './support/directory.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const ISSUER = 'https://accounts.example.test';
const SUBJECT = 'external-subject-must-never-leak';
const admin ={ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const KEY_ID = 'tasuke-agent-test';
// In the future of the real clock: MongoDB's TTL monitor (real time) never purges a session, used token or inbox row mid-test.
const START = new Date('2036-06-01T12:00:00.000Z');

/** Test-only protected route: proves the guard and `@CurrentActor()`; it is not part of the production app. */
@Controller({ path: 'probe/agent', version: '1' })
@UseGuards(AgentAuthGuard)
class AgentProbeController {
  @Get()
  whoAmI(@CurrentActor() actor: ActorRef): ActorRef {
    return actor;
  }
}

describe('agent authentication through the app (ADR-0016)', () => {
  let testApp: TestApp;
  let clock: FakeClock;
  let idpKey: CryptoKey;
  let http: ReturnType<typeof request>;
  let agentId: string;
  const lines: string[] = [];

  const externalToken = (claims: Record<string, unknown> = {}, key: CryptoKey = idpKey): Promise<string> => {
    const now = Math.floor(clock.now().getTime() / 1000);
    return new SignJWT({ iss: ISSUER, aud: 'tasuke-agent', sub: SUBJECT, jti: randomUUID(), iat: now, exp: now + 60, ...claims }).setProtectedHeader({ alg: 'ES256', kid: 'idp-1' }).sign(key);
  };
  const exchange = (subjectToken: string) => http.post('/v1/auth/exchange').send({ subjectToken });
  const accessTokenOf = async (): Promise<string> => ((await exchange(await externalToken())).body as { accessToken: string }).accessToken;
  const whoAmI = (token: string) => http.get('/v1/probe/agent').set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    clock = new FakeClock(START);
    const pair = await generateKeyPair('ES256');
    idpKey = pair.privateKey;
    const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'idp-1', alg: 'ES256', use: 'sig' }] });
    const provider = { name: 'google', issuer: ISSUER, jwksUri: `${ISSUER}/jwks`, audience: 'tasuke-agent' } as const;
    testApp = await createTestApp({
      clock,
      ids: new FakeIdGenerator(),
      imports: [IdentityModule],
      controllers: [AgentProbeController],
      agentAuth: { providers: [provider], tokenKey: { privateKeyPem: tasukePem, keyId: KEY_ID } },
      externalTokenVerifier: new JoseExternalTokenVerifier(clock, lazyUsedTokenStore(() => testApp), () => jwks),
    });
    http = request(testApp.app.getHttpServer());
  });
  afterAll(async () => {
    await testApp.close();
  });
  beforeEach(async () => {
    const connection = testApp.get<Connection>(MONGO_CONNECTION);
    await Promise.all(['agents', 'products', 'teams', 'outbox', 'inbox', 'audit_entries'].map((name) => connection.collection(name).deleteMany({})));
    await clearDirectory(testApp); // the identities of the agents just deleted (ADR-0030 §3)
    agentId = expectOk(await testApp.get(RegisterAgent).execute({ actor: admin, displayName: 'Ada Lovelace', email: 'ada@example.test' })).agentId;
    expectOk(await testApp.get(LinkAgentIdentity).execute({ actor: admin, agentId, provider: 'google', subject: SUBJECT }));
    lines.length = 0;
    const record = (message: unknown): void => void lines.push(String(message));
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) vi.spyOn(Logger.prototype, level).mockImplementation(record);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    clock.advance({ milliseconds: START.getTime() - clock.now().getTime() }); // whatever a test did to the shared clock, the next starts at START
  });

  it('exchanges a provider token for a 15 minute Bearer token that is never cached', async () => {
    const res = await exchange(await externalToken()).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({ accessToken: expect.any(String), tokenType: 'Bearer', expiresIn: 900 });
  });

  // ADR-0021 ("Audit records the agent"): an exchange changes no aggregate, so it records its own events, which the audit trail projects. Ids and facts only.
  describe('the audit trail of the exchange', () => {
    const outbox = () => testApp.get<Connection>(MONGO_CONNECTION).collection('outbox');
    const exchangeEvents = () => outbox().countDocuments({ type: { $regex: '^identity\\.token-exchange' } });
    const audit = () => testApp.get<AuditEntryRepository>(AUDIT_ENTRY_REPOSITORY);
    const everythingStored = async (): Promise<string> =>
      JSON.stringify([await outbox().find().toArray(), await testApp.get<Connection>(MONGO_CONNECTION).collection('audit_entries').find().toArray(), lines]);

    it('audits a successful exchange: the agent and the provider, the agent as the actor, and nothing of the token, the subject or the name', async () => {
      const token = await externalToken();
      await exchange(token).expect(200);
      await vi.waitFor(async () => expect((await audit().listByAggregate('Agent', agentId)).filter((e) => e.eventType === 'identity.token-exchanged')).toHaveLength(1));
      const entry = (await audit().listByAggregate('Agent', agentId)).find((e) => e.eventType === 'identity.token-exchanged');
      expect([entry?.facts, entry?.actor, entry?.productId]).toEqual([{ agentId, provider: 'google' }, { type: 'AGENT', id: agentId }, null]);
      expect(await everythingStored()).not.toMatch(new RegExp(`${SUBJECT}|${token}|Ada Lovelace|ada@example`));
    });

    // The provider's accounts are not Tasuke's: any ordinary account could grow an outbox that is never purged, so an identity no active agent holds is LOGGED (the provider and a
    // constant reason), never audited, and the log never names the subject.
    it('logs, and does not audit, an identity the provider vouched for but no active agent holds: the provider and a constant reason, never the subject', async () => {
      const before = await exchangeEvents();
      await exchange(await externalToken({ sub: 'nobody-linked' })).expect(401);
      expectOk(await testApp.get(DeactivateAgent).execute({ actor: admin, agentId }));
      await exchange(await externalToken()).expect(401); // the same identity, now of an inactive agent
      expect(await exchangeEvents()).toBe(before);
      expect(lines.filter((line) => line === 'token_exchange_failed reason=AGENT_UNAVAILABLE provider=google')).toHaveLength(2);
      expect(await everythingStored()).not.toMatch(new RegExp(`nobody-linked|${SUBJECT}`));
    });

    // A credential that did not verify proves nobody: a row per attempt would let anyone grow a store that is never purged, so these are logged and rate limited, not audited.
    it('audits nothing for a token that does not verify: a bad signature, an expired token, the wrong audience or issuer, garbage', async () => {
      const wrongKey = (await generateKeyPair('ES256')).privateKey;
      const before = await exchangeEvents();
      for (const attempt of [
        await externalToken({}, wrongKey),
        await externalToken({ exp: Math.floor(clock.now().getTime() / 1000) - 600 }),
        await externalToken({ aud: 'tasuke-contact' }),
        await externalToken({ iss: 'https://evil.example.test' }),
        'garbage',
      ]) await exchange(attempt).expect(401);
      expect(await exchangeEvents()).toBe(before);
    });
  });

  it('authenticates with the issued token and hands the use cases an ActorRef loaded from Tasuke', async () => {
    const res = await whoAmI(await accessTokenOf()).expect(200);
    expect(res.body).toEqual({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], teamIds: [] });
  });

  it('puts the teams of the agent in its ActorRef, read from the products context at every request, with the same token', async () => {
    const productId = expectOk(await testApp.get(CreateProduct).execute({ actor: admin, name: 'iBuilder', prefix: 'IBU', ownerMembership: false })).productId;
    expectOk(await testApp.get(GrantProductRole).execute({ actor: admin, agentId, productId, role: 'AGENT' }));
    const productAdmin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId, role: 'PRODUCT_ADMIN' }], teamIds: [] };
    const teamId = await helpDeskOf(testApp, productId); // seeded by CreateProduct (ADR-0030)
    const token = await accessTokenOf();
    expect((await whoAmI(token).expect(200)).body).toMatchObject({ teamIds: [] });
    expectOk(await testApp.get(AddTeamMember).execute({ actor: productAdmin, teamId, agentId }));
    expect((await whoAmI(token).expect(200)).body).toMatchObject({ teamIds: [teamId] });
    expectOk(await testApp.get(RemoveTeamMember).execute({ actor: productAdmin, teamId, agentId }));
    expect((await whoAmI(token).expect(200)).body).toMatchObject({ teamIds: [] });
  });

  it('applies role changes at once with the same token: roles are never in it (golden rule 9)', async () => {
    const token = await accessTokenOf();
    const productId = expectOk(await testApp.get(CreateProduct).execute({ actor: admin, name: 'iBuilder', prefix: 'IBU', ownerMembership: false })).productId; // a role is held in a product that exists
    expectOk(await testApp.get(GrantProductRole).execute({ actor: admin, agentId, productId, role: 'SUPERVISOR' }));
    expect((await whoAmI(token).expect(200)).body).toMatchObject({ memberships: [{ productId, role: 'SUPERVISOR' }] });
  });

  it('stops honouring a token, and refuses a new exchange, once the agent is deactivated', async () => {
    const token = await accessTokenOf();
    expectOk(await testApp.get(DeactivateAgent).execute({ actor: admin, agentId }));
    const [guarded, exchanged] = [await whoAmI(token).expect(401), await exchange(await externalToken()).expect(401)];
    expect(guarded.body).toMatchObject({ code: 'AUTHENTICATION_FAILED', detail: 'Authentication failed' });
    expect(exchanged.body).toMatchObject({ code: 'AUTHENTICATION_FAILED', detail: 'Authentication failed' });
  });

  it('answers the exact same 401 for every exchange failure, so nothing reveals whether the agent exists', async () => {
    const wrongKey = (await generateKeyPair('ES256')).privateKey;
    const attempts = [
      await externalToken({ sub: 'nobody-linked' }),
      await externalToken({ exp: Math.floor(clock.now().getTime() / 1000) - 600 }),
      await externalToken({ aud: 'tasuke-contact' }),
      await externalToken({ iss: 'https://evil.example.test' }),
      await externalToken({}, wrongKey),
      'garbage',
    ];
    const bodies = [];
    for (const attempt of attempts) {
      const res = await exchange(attempt).expect(401);
      expect(res.headers['content-type']).toContain('application/problem+json');
      const { status, title, detail, code, type } = problemDetailsSchema.parse(res.body);
      bodies.push({ status, title, detail, code, type });
      expect(JSON.stringify(res.body)).not.toMatch(new RegExp(`${SUBJECT}|nobody-linked|expired|audience|signature`, 'i'));
    }
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
    expect(bodies[0]).toMatchObject({ status: 401, code: 'AUTHENTICATION_FAILED' });
  });

  it('validates the exchange body', async () => {
    const res = await http.post('/v1/auth/exchange').send({}).expect(422);
    expect(validationProblemDetailsSchema.parse(res.body).code).toBe('VALIDATION_FAILED');
  });

  describe('AgentAuthGuard rejects, always with the same generic 401', () => {
    const expectGeneric = async (header: string | undefined) => {
      const req = http.get('/v1/probe/agent');
      const res = await (header === undefined ? req : req.set('Authorization', header)).expect(401);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(res.body).toMatchObject({ status: 401, code: 'AUTHENTICATION_FAILED', detail: 'Authentication failed' });
    };

    it('without credentials, with another scheme or with garbage', async () => {
      await expectGeneric(undefined);
      await expectGeneric('Basic dXNlcjpwYXNz');
      await expectGeneric('Bearer');
      await expectGeneric('Bearer not-a-jwt');
    });

    it('with an external provider token, even a valid one (it is not a Tasuke token)', async () => {
      await expectGeneric(`Bearer ${await externalToken()}`);
    });

    it('with a customer token (audience tasuke-contact) signed with the Tasuke key', async () => {
      const now = Math.floor(clock.now().getTime() / 1000);
      const customer = await new SignJWT({ iss: 'tasuke', aud: 'tasuke-contact', sub: agentId, iat: now, exp: now + 60 })
        .setProtectedHeader({ alg: 'EdDSA', kid: KEY_ID })
        .sign(createPrivateKey(tasukePem));
      await expectGeneric(`Bearer ${customer}`);
    });

    it('with an expired Tasuke token', async () => {
      const token = await accessTokenOf();
      clock.advance({ minutes: 16 });
      await expectGeneric(`Bearer ${token}`);
    });

    it('challenging every 401 with the Bearer scheme (RFC 6750), and never a successful answer', async () => {
      const rejected = await http.get('/v1/probe/agent').expect(401);
      expect(rejected.headers['www-authenticate']).toBe('Bearer');
      const accepted = await whoAmI(await accessTokenOf()).expect(200);
      expect(accepted.headers['www-authenticate']).toBeUndefined();
    });
  });

  it('never logs tokens, the Authorization header or the subject', async () => {
    const token = await accessTokenOf();
    const external = await externalToken();
    await whoAmI(token).expect(200);
    await exchange(external).expect(200);
    await exchange(await externalToken({ aud: 'tasuke-contact' })).expect(401);
    await http.get('/v1/probe/agent').set('Authorization', 'Bearer leaky-token-value').expect(401);
    const everything = lines.join('\n');
    expect(everything).toContain('reason='); // the safe reason codes are logged...
    expect(everything).not.toMatch(new RegExp(`${token}|${external}|leaky-token-value|Bearer|authorization|${SUBJECT}|ada@example`, 'i')); // ...and nothing else
  });
});

describe('agent authentication when the identity provider is unreachable', () => {
  let testApp: TestApp;
  const lines: string[] = [];
  const provider = { name: 'google', issuer: ISSUER, jwksUri: `${ISSUER}/jwks`, audience: 'tasuke-agent' } as const;

  beforeAll(async () => {
    const clock = new FakeClock(START);
    testApp = await createTestApp({
      clock,
      agentAuth: { providers: [provider], tokenKey: { privateKeyPem: tasukePem, keyId: KEY_ID } },
      externalTokenVerifier: new JoseExternalTokenVerifier(clock, lazyUsedTokenStore(() => testApp), () => () => Promise.reject(new TypeError('fetch failed'))),
    });
  });
  afterAll(async () => {
    await testApp.close();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('answers a retryable 503 problem, not the 401 of a bad credential, and logs only the provider name and a reason code', async () => {
    lines.length = 0;
    const record = (message: unknown): void => void lines.push(String(message));
    for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(Logger.prototype, level).mockImplementation(record);
    const now = Math.floor(START.getTime() / 1000);
    const { privateKey } = await generateKeyPair('ES256');
    const external = await new SignJWT({ iss: ISSUER, aud: 'tasuke-agent', sub: SUBJECT, jti: randomUUID(), iat: now, exp: now + 60 }).setProtectedHeader({ alg: 'ES256', kid: 'idp-1' }).sign(privateKey);

    const res = await request(testApp.app.getHttpServer()).post('/v1/auth/exchange').send({ subjectToken: external }).expect(503);

    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body).toMatchObject({ status: 503, code: 'IDENTITY_PROVIDER_UNAVAILABLE', detail: 'An unexpected error occurred' });
    expect(JSON.stringify(res.body)).not.toMatch(/google|fetch|jwks/i);
    const everything = lines.join('\n');
    expect(everything).toContain('token_exchange_provider_unavailable provider=google reason=JWKS_FETCH_FAILED');
    expect(everything).not.toMatch(new RegExp(`${external}|${SUBJECT}|fetch failed`));
  });
});

describe('agent authentication when nothing is configured', () => {
  let testApp: TestApp;
  beforeAll(async () => {
    testApp = await createTestApp({ imports: [IdentityModule], controllers: [AgentProbeController] });
  });
  afterAll(async () => {
    await testApp.close();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('answers the token exchange with a 404 problem: the feature does not exist in this deployment', async () => {
    const res = await request(testApp.app.getHttpServer()).post('/v1/auth/exchange').send({ subjectToken: 'x.y.z' }).expect(404);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body).toMatchObject({ code: 'TOKEN_EXCHANGE_DISABLED', status: 404 });
  });

  it('answers a generic 500 problem on guarded routes, whatever the request carries, and logs the missing variable', async () => {
    const lines: string[] = [];
    vi.spyOn(Logger.prototype, 'error').mockImplementation((message: unknown) => void lines.push(String(message)));
    const server = request(testApp.app.getHttpServer());
    for (const res of [await server.get('/v1/probe/agent').expect(500), await server.get('/v1/probe/agent').set('Authorization', 'Bearer a.b.c').expect(500)]) {
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(res.headers['www-authenticate']).toBeUndefined(); // not an authentication failure of the caller
      expect(res.body).toMatchObject({ status: 500, code: 'AUTHENTICATION_NOT_CONFIGURED', detail: 'An unexpected error occurred' });
      expect(JSON.stringify(res.body)).not.toContain('AGENT_TOKEN_SIGNING_KEY');
    }
    expect(lines.join('\n')).toContain('agent_auth_not_configured variable=AGENT_TOKEN_SIGNING_KEY');
  });
});
