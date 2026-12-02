import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { Controller, Get, Logger, UseGuards } from '@nestjs/common';
import { problemDetailsSchema } from '@tasuke/contracts';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { CryptoKey } from 'jose';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigurePersonalAccessTokensSetting } from '../src/installation/application/personal-access-tokens-setting.js';
import { CreateApiKey } from '../src/identity/application/create-api-key.js';
import { CreatePersonalAccessToken } from '../src/identity/application/create-personal-access-token.js';
import { DeactivateAgent } from '../src/identity/application/deactivate-agent.js';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { RevokeMyPersonalAccessToken } from '../src/identity/application/revoke-personal-access-token.js';
import { RevokeProductRole } from '../src/identity/application/revoke-product-role.js';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import { IdentityModule } from '../src/identity/identity.module.js';
import { AgentAuthGuard, CurrentActor } from '../src/identity/infrastructure/http/agent-auth.guard.js';
import { ApiKeyGuard, CurrentService } from '../src/identity/infrastructure/http/api-key.guard.js';
import { JoseExternalTokenVerifier } from '../src/identity/infrastructure/jose-external-token.verifier.js';
import { CreateProduct } from '../src/products/application/create-product.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { clearDirectory } from './support/directory.js';
import { lazyUsedTokenStore } from './support/lazy-used-token-store.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const ISSUER = 'https://accounts.example.test';
const SUBJECT = 'external-subject-of-ada';
const ORIGIN = 'https://acme.desk.example.com';
const DAY = 86_400_000;
const START = TTL_SAFE_EPOCH;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const system = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;

/** Test-only routes: they prove what each guard leaves on the request; they are not part of the production app. */
@Controller({ path: 'probe/pat', version: '1' })
class PersonalAccessTokenProbeController {
  @Get('agent')
  @UseGuards(AgentAuthGuard)
  agent(@CurrentActor() actor: ActorRef): ActorRef {
    return actor;
  }

  @Get('service')
  @UseGuards(ApiKeyGuard)
  service(@CurrentService() actor: ActorRef): ActorRef {
    return actor;
  }
}

/** ADR-0131 §1, §2, §4, §5 through the app: a personal access token authenticates as its agent, in every product the agent belongs to, and as nothing else. */
describe('personal access tokens through the app (ADR-0131)', () => {
  let testApp: TestApp;
  let clock: FakeClock;
  let idpKey: CryptoKey;
  let http: ReturnType<typeof request>;
  let agentId: string;
  let productA: string;
  let productB: string;
  let token: string;
  let tokenId: string;
  const lines: string[] = [];

  const sessionToken = async (): Promise<string> => {
    const now = Math.floor(clock.now().getTime() / 1000);
    const subjectToken = await new SignJWT({ iss: ISSUER, aud: 'tasuke-agent', sub: SUBJECT, jti: randomUUID(), iat: now, exp: now + 60 }).setProtectedHeader({ alg: 'ES256', kid: 'idp-1' }).sign(idpKey);
    return ((await http.post('/v1/auth/exchange').send({ subjectToken })).body as { accessToken: string }).accessToken;
  };
  const bearer = (value: string): Record<string, string> => ({ Authorization: `Bearer ${value}` });
  const whoAmI = (value: string) => http.get('/v1/probe/pat/agent').set(bearer(value));
  const expectGeneric401 = (res: request.Response): void => {
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toBe('Bearer');
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(res.body)).toMatchObject({ status: 401, code: 'AUTHENTICATION_FAILED', detail: 'Authentication failed' });
  };
  const setSwitch = async (enabled: boolean): Promise<void> => void expectOk(await testApp.get(ConfigurePersonalAccessTokensSetting).execute({ actor: system, enabled }));
  const createToken = async (name: string, expiresInDays?: number | null, ownerId: string = agentId) =>
    expectOk(await testApp.get(CreatePersonalAccessToken).execute({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ownerId, tenantAdmin: false, memberships: [], teamIds: [] }, name, ...(expiresInDays === undefined ? {} : { expiresInDays }) }));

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
      controllers: [PersonalAccessTokenProbeController],
      agentAuth: { providers: [provider], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
      externalTokenVerifier: new JoseExternalTokenVerifier(clock, lazyUsedTokenStore(() => testApp), () => jwks),
      mcpAuthorization: { publicUrl: ORIGIN },
    });
    http = request(testApp.app.getHttpServer());
  });
  afterAll(async () => {
    await testApp.close();
  });
  beforeEach(async () => {
    const connection = testApp.get<Connection>(MONGO_CONNECTION);
    await Promise.all(['agents', 'products', 'teams', 'api_keys', 'personal_access_tokens', 'integration_settings', 'outbox', 'inbox', 'audit_entries'].map((name) => connection.collection(name).deleteMany({})));
    await clearDirectory(testApp);
    agentId = expectOk(await testApp.get(RegisterAgent).execute({ actor: system, displayName: 'Ada Lovelace', email: 'ada@example.test' })).agentId;
    expectOk(await testApp.get(LinkAgentIdentity).execute({ actor: system, agentId, provider: 'google', subject: SUBJECT }));
    expectOk(await testApp.get(SetTenantAdmin).execute({ actor: system, agentId, tenantAdmin: true })); // an administrator: the token must still not act as one
    const create = testApp.get(CreateProduct);
    productA = expectOk(await create.execute({ actor: system, name: 'iBuilder', prefix: 'IBU', ownerMembership: false, timeZone: 'America/Santiago' })).productId;
    productB = expectOk(await create.execute({ actor: system, name: 'iPayroll', prefix: 'IPA', ownerMembership: false, timeZone: 'America/Santiago' })).productId;
    await setSwitch(true);
    expectOk(await testApp.get(GrantProductRole).execute({ actor: system, agentId, productId: productA, role: 'AGENT' }));
    expectOk(await testApp.get(GrantProductRole).execute({ actor: system, agentId, productId: productB, role: 'SUPERVISOR' }));
    ({ token, personalAccessTokenId: tokenId } = await createToken('ci'));
    lines.length = 0;
    const record = (message: unknown): void => void lines.push(String(message));
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) vi.spyOn(Logger.prototype, level).mockImplementation(record);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    clock.advance({ milliseconds: START.getTime() - clock.now().getTime() });
  });

  it('authenticates as the agent in both of its products, with the roles of each, never as an administrator, with the token marker', async () => {
    const res = await whoAmI(token).expect(200);
    expect(res.body).toMatchObject({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, credential: 'PERSONAL_ACCESS_TOKEN' });
    expect((res.body as { memberships: unknown[] }).memberships).toEqual(expect.arrayContaining([{ productId: productA, role: 'AGENT' }, { productId: productB, role: 'SUPERVISOR' }]));
  });

  it('loads the roles of the agent on every call: a role revoked meanwhile is gone for the same token', async () => {
    expectOk(await testApp.get(RevokeProductRole).execute({ actor: system, agentId, productId: productB }));
    const res = await whoAmI(token).expect(200);
    expect((res.body as { memberships: unknown[] }).memberships).toEqual([{ productId: productA, role: 'AGENT' }]);
  });

  // The write is fire-and-forget: the test proves that it happens (and when not), not that it is fast.
  it('records the last use once, and not again within a minute', async () => {
    const read = async (): Promise<Date | null> => {
      const doc = await testApp.get<Connection>(MONGO_CONNECTION).collection('personal_access_tokens').findOne({ _id: toBinary(tokenId) }, { projection: { lastUsedAt: 1 } });
      return (doc?.['lastUsedAt'] as Date | null | undefined) ?? null;
    };
    const arrives = { timeout: 20_000, interval: 25 } as const;
    expect(await read()).toBeNull();
    await whoAmI(token).expect(200);
    await vi.waitFor(async () => expect(await read()).not.toBeNull(), arrives);
    const first = (await read()) as Date;
    clock.advance({ seconds: 30 });
    await whoAmI(token).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 200)); // a write that should not happen has had its chance
    expect(await read()).toEqual(first);
    clock.advance({ seconds: 31 });
    await whoAmI(token).expect(200);
    await vi.waitFor(async () => expect(((await read()) as Date).getTime()).toBeGreaterThan(first.getTime()), arrives);
  });

  it('refuses a request with an Origin header, even with a valid token', async () => {
    expectGeneric401(await http.get('/v1/probe/pat/agent').set(bearer(token)).set('Origin', 'https://evil.example'));
  });

  it('refuses every token while the organization switch is off, and honours them again when it is turned on', async () => {
    await setSwitch(false);
    expectGeneric401(await whoAmI(token));
    await setSwitch(true);
    await whoAmI(token).expect(200);
  });

  it('refuses a revoked token at the next call', async () => {
    await whoAmI(token).expect(200);
    expectOk(await testApp.get(RevokeMyPersonalAccessToken).execute({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], teamIds: [] }, personalAccessTokenId: tokenId }));
    expectGeneric401(await whoAmI(token));
  });

  it('refuses an expired token, and serves one without expiry for good', async () => {
    const forever = await createToken('forever', null);
    const short = await createToken('short', 30);
    clock.advance({ milliseconds: 31 * DAY });
    expectGeneric401(await whoAmI(short.token));
    await whoAmI(forever.token).expect(200);
  });

  it('refuses the token of a deactivated agent', async () => {
    // not the administrator: the last administrator of an organization cannot be deactivated
    const bob = expectOk(await testApp.get(RegisterAgent).execute({ actor: system, displayName: 'Bob' })).agentId;
    const bobsToken = (await createToken('bob', undefined, bob)).token;
    await whoAmI(bobsToken).expect(200);
    expectOk(await testApp.get(DeactivateAgent).execute({ actor: system, agentId: bob }));
    expectGeneric401(await whoAmI(bobsToken));
  });

  it('answers the same 401 for an unknown token, a wrong secret and a value that only looks like a token, and logs constant reasons only', async () => {
    const [prefix] = /^tsp_([0-9a-f]{16})_/.exec(token)?.slice(1) as [string];
    const attempts = [`tsp_${'0'.repeat(16)}_${'a'.repeat(43)}`, `tsp_${prefix}_${'a'.repeat(43)}`, 'tsp_garbage'];
    const bodies = [];
    for (const attempt of attempts) {
      const res = await whoAmI(attempt);
      expectGeneric401(res);
      const { status, title, detail, code, type } = problemDetailsSchema.parse(res.body);
      bodies.push({ status, title, detail, code, type });
    }
    expect(new Set(bodies.map((body) => JSON.stringify(body))).size).toBe(1);
    const logged = lines.join('\n');
    expect(logged).toContain('agent_auth_failed reason=');
    expect(logged).not.toContain(token);
    expect(logged).not.toContain(prefix);
  });

  it('keeps a tenant admin\'s token out of the tenant-admin routes while the same agent\'s session token gets through', async () => {
    const body = { productId: productA, label: 'Backoffice', scopes: ['tickets:read'] };
    const refused = await http.post('/v1/api-keys').set(bearer(token)).send(body).expect(403);
    expect(problemDetailsSchema.parse(refused.body)).toMatchObject({ status: 403 });
    expect(await testApp.get<Connection>(MONGO_CONNECTION).collection('api_keys').countDocuments({})).toBe(0);
    const session = await sessionToken();
    await http.post('/v1/api-keys').set(bearer(session)).send(body).expect(201);
  });

  it('leaves the session token (JWT) path as it was', async () => {
    const jwt = await sessionToken();
    const res = await whoAmI(jwt).expect(200);
    expect(res.body).toMatchObject({ type: 'AGENT', agentId, tenantAdmin: true });
    expect(res.body).not.toHaveProperty('credential');
    await whoAmI(`${jwt}x`).expect(401);
    await http.get('/v1/probe/pat/agent').expect(401);
    expectGeneric401(await http.get('/v1/probe/pat/agent').set('Authorization', 'Bearer not.a.token'));
  });

  describe('never interchangeable with an API key (golden rule 10)', () => {
    it('does not authenticate an API key as a token, in Authorization or anywhere else', async () => {
      const { key } = expectOk(await testApp.get(CreateApiKey).execute({ actor: system, productId: productA, label: 'Backoffice', scopes: ['tickets:read'] }));
      expectGeneric401(await whoAmI(key));
      await http.get('/v1/probe/pat/agent').set('X-API-Key', key).expect(401);
      await http.get('/v1/probe/pat/service').set('X-API-Key', key).expect(200);
    });

    it('refuses a personal access token in X-API-Key', async () => {
      const res = await http.get('/v1/probe/pat/service').set('X-API-Key', token);
      expect(res.status).toBe(401);
      expect(res.headers['www-authenticate']).toBe('ApiKey');
    });
  });

  describe('the identities of its agent (ADR-0102 §4.4, §4.5, ADR-0131 §5)', () => {
    const notAllowed = (res: request.Response): void => {
      expect(res.status).toBe(403);
      expect(problemDetailsSchema.parse(res.body)).toMatchObject({ code: 'PERSONAL_ACCESS_TOKEN_NOT_ALLOWED' });
    };

    it('cannot start or finish linking another identity, nor unlink one', async () => {
      notAllowed(await http.post('/v1/me/identities/link').set(bearer(token)).send({ provider: 'google', redirectUri: `${ORIGIN}/callback` }));
      notAllowed(await http.post('/v1/me/identities/link/callback').set(bearer(token)).send({ state: 'a'.repeat(20), code: 'code' }));
      notAllowed(await http.delete('/v1/me/identities/google').set(bearer(token)));
    });

    it('leaves the rest of the profile open to it, and the session token path of the same routes as it was', async () => {
      await http.get('/v1/me/profile').set(bearer(token)).expect(200);
      const session = await sessionToken();
      const unlinked = await http.delete('/v1/me/identities/google').set(bearer(session));
      expect(unlinked.status).not.toBe(403); // the only identity (and the current session's): a 409, not the token's refusal
    });
  });

  describe('where a token is never accepted (ADR-0131 §5)', () => {
    it('is not accepted by the MCP: /v1/mcp keeps its own OAuth and answers the uniform 401', async () => {
      const res = await http.post('/v1/mcp').set(bearer(token)).send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
      expect([res.status, res.body]).toEqual([401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized' } }]);
    });

    it('is not a credential of the panel session routes: as the subject token of an exchange or a session it proves nobody', async () => {
      await http.post('/v1/auth/exchange').send({ subjectToken: token }).expect(401);
      await http.post('/v1/auth/sessions').send({ subjectToken: token }).expect(401);
      await http.post('/v1/auth/sessions/refresh').send({ refreshToken: token }).expect(401);
    });

    it('cannot list or revoke the connected AIs of its agent', async () => {
      const listed = await http.get('/v1/me/mcp-grants').set(bearer(token));
      expect(listed.status).toBe(403);
      expect(problemDetailsSchema.parse(listed.body)).toMatchObject({ code: 'PERSONAL_ACCESS_TOKEN_NOT_ALLOWED' });
      const revoked = await http.delete(`/v1/me/mcp-grants/${randomUUID()}`).set(bearer(token));
      expect(revoked.status).toBe(403);
      expect(problemDetailsSchema.parse(revoked.body)).toMatchObject({ code: 'PERSONAL_ACCESS_TOKEN_NOT_ALLOWED' });
      const session = await sessionToken();
      await http.get('/v1/me/mcp-grants').set(bearer(session)).expect(200);
    });
  });
});
