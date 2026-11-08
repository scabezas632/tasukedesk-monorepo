import { createHash, createPrivateKey, generateKeyPairSync, randomUUID } from 'node:crypto';
import { Controller, Get, Logger, UseGuards } from '@nestjs/common';
import { agentProfileSchema, agentSessionSchema, problemDetailsSchema, validationProblemDetailsSchema } from '@tasuke/contracts';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { CryptoKey } from 'jose';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeactivateAgent } from '../src/identity/application/deactivate-agent.js';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import type { AgentRepository } from '../src/identity/domain/agent.repository.js';
import { AGENT_REPOSITORY } from '../src/identity/identity.tokens.js';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { IdentityModule } from '../src/identity/identity.module.js';
import { AgentAuthGuard, CurrentActor } from '../src/identity/infrastructure/http/agent-auth.guard.js';
import { JoseExternalTokenVerifier } from '../src/identity/infrastructure/jose-external-token.verifier.js';
import { DIRECTORY_COLLECTIONS } from '../src/shared/infrastructure/directory/directory.schema.js';
import { InMemoryRateLimiter } from '../src/shared/infrastructure/in-memory-rate-limiter.js';
import { DIRECTORY_CONNECTION, MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { lazyUsedTokenStore } from './support/lazy-used-token-store.js';
import { clearDirectory } from './support/directory.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const ISSUER = 'https://accounts.example.test';
const OIDC_ISSUER = 'https://oidc.example.test';
const SUBJECT = 'external-subject-must-never-leak';
const admin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const KEY_ID = 'tasuke-agent-test';
const START = TTL_SAFE_EPOCH;
const MAX_SECONDS = 3_600;
const IDLE_SECONDS = 1_800;
const ADDRESS_LIMIT = 6;
const REFRESH_LIMIT = 3;
const WINDOW_SECONDS = 60;
const GRACE_SECONDS = 30;
/** The hash the API keeps of a refresh token (`tsr_` + secret): what the stored session names, never the token. */
const hashOf = (token: string): string => createHash('sha256').update(token.slice('tsr_'.length)).digest('hex');

/** Test-only protected route: proves that the access token of a session is an ordinary agent token. */
@Controller({ path: 'probe/agent', version: '1' })
@UseGuards(AgentAuthGuard)
class AgentProbeController {
  @Get()
  whoAmI(@CurrentActor() actor: ActorRef): ActorRef {
    return actor;
  }
}

interface Session {
  accessToken: string;
  refreshToken: string;
  sessionExpiresAt: string;
  expiresIn: number;
}

/**
 * The server-side session of the panel BFF through the real app (ADR-0040): open, refresh with rotation, reuse detection with its grace window, expiry on the injected clock,
 * deactivation, logout, the limits and the audit trail. The refresh token is a secret between the BFF and the API: nothing here may find it, or the subject, anywhere but the response.
 */
describe('agent sessions through the app: /v1/auth/sessions (ADR-0040)', () => {
  let testApp: TestApp;
  let clock: FakeClock;
  let idpKey: CryptoKey;
  let http: ReturnType<typeof request>;
  let agentId: string;
  let sessionBudget: InMemoryRateLimiter;
  let addressBudget: InMemoryRateLimiter;
  const lines: string[] = [];

  const externalToken = (claims: Record<string, unknown> = {}, key: CryptoKey = idpKey): Promise<string> => {
    const now = Math.floor(clock.now().getTime() / 1000);
    return new SignJWT({ iss: ISSUER, aud: 'tasuke-agent', sub: SUBJECT, jti: randomUUID(), iat: now, exp: now + 60, ...claims }).setProtectedHeader({ alg: 'ES256', kid: 'idp-1' }).sign(key);
  };
  const open = async (token?: string) => http.post('/v1/auth/sessions').send({ subjectToken: token ?? (await externalToken()) });
  /** Opens a session and checks what every later step relies on: 201 and the documented shape. */
  const opened = async (): Promise<Session> => {
    const res = await open();
    expect(res.status).toBe(201);
    return agentSessionSchema.parse(res.body);
  };
  const refresh = (refreshToken: string) => http.post('/v1/auth/sessions/refresh').send({ refreshToken });
  const refreshed = async (refreshToken: string): Promise<Session> => (await refresh(refreshToken).expect(200)).body as Session;
  const logout = (refreshToken: string) => http.post('/v1/auth/sessions/revocation').send({ refreshToken });
  const whoAmI = (token: string) => http.get('/v1/probe/agent').set('Authorization', `Bearer ${token}`);
  const connection = () => testApp.get<Connection>(MONGO_CONNECTION);
  /** ADR-0030 §3: the sessions and the used provider tokens live in the directory database, which a refresh asks before any tenant is known. */
  const directory = () => testApp.get<Connection>(DIRECTORY_CONNECTION);

  beforeAll(async () => {
    clock = new FakeClock(START);
    const pair = await generateKeyPair('ES256');
    idpKey = pair.privateKey;
    const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'idp-1', alg: 'ES256', use: 'sig' }] });
    const provider = { name: 'google', issuer: ISSUER, jwksUri: `${ISSUER}/jwks`, audience: 'tasuke-agent' } as const;
    // An OIDC provider whose ID tokens have no jti and live an hour (A8): configured to say so.
    const oidc = { name: 'oidc', issuer: OIDC_ISSUER, jwksUri: `${OIDC_ISSUER}/jwks`, audience: 'tasuke-agent', requireJti: false, maxTokenAgeSeconds: 3600 } as const;
    addressBudget = new InMemoryRateLimiter(clock, { limit: ADDRESS_LIMIT, windowSeconds: WINDOW_SECONDS, maxKeys: 100 });
    sessionBudget = new InMemoryRateLimiter(clock, { limit: REFRESH_LIMIT, windowSeconds: WINDOW_SECONDS, maxKeys: 100 });
    testApp = await createTestApp({
      clock,
      ids: new FakeIdGenerator(),
      imports: [IdentityModule],
      controllers: [AgentProbeController],
      agentAuth: { providers: [provider, oidc], tokenKey: { privateKeyPem: tasukePem, keyId: KEY_ID } },
      agentSession: { policy: { maxSeconds: MAX_SECONDS, idleSeconds: IDLE_SECONDS } },
      externalTokenVerifier: new JoseExternalTokenVerifier(clock, lazyUsedTokenStore(() => testApp), () => jwks),
      exchangeAddressRateLimiter: addressBudget,
      sessionRefreshRateLimiter: sessionBudget,
    });
    http = request(testApp.app.getHttpServer());
  });
  afterAll(async () => {
    await testApp.close();
  });
  beforeEach(async () => {
    await Promise.all(['agents', 'agent_sign_ins', 'outbox', 'inbox', 'audit_entries'].map((name) => connection().collection(name).deleteMany({})));
    await clearDirectory(testApp); // the identities of the agents just deleted (ADR-0030 §3)
    await Promise.all([DIRECTORY_COLLECTIONS.agentSessions, 'agent_used_tokens'].map((name) => directory().collection(name).deleteMany({})));
    agentId = expectOk(await testApp.get(RegisterAgent).execute({ actor: admin, displayName: 'Ada Lovelace', email: 'ada@example.test' })).agentId;
    expectOk(await testApp.get(LinkAgentIdentity).execute({ actor: admin, agentId, provider: 'google', subject: SUBJECT }));
    lines.length = 0;
    const record = (message: unknown): void => void lines.push(String(message));
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) vi.spyOn(Logger.prototype, level).mockImplementation(record);
    clock.advance({ seconds: 3_600 }); // the limiters live as long as the file: a window of its own for every test
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('opening a session', () => {
    it('answers 201 with an access token, a refresh token and when the session ends at the latest, never cached', async () => {
      const startedAt = clock.now();
      const res = await open();
      expect(res.status).toBe(201);
      expect(res.headers['cache-control']).toBe('no-store');
      const session = agentSessionSchema.parse(res.body);
      expect(session).toMatchObject({ tokenType: 'Bearer', expiresIn: 900, refreshToken: expect.stringMatching(/^tsr_[A-Za-z0-9_-]{43}$/) });
      expect(new Date(session.sessionExpiresAt).getTime()).toBe(startedAt.getTime() + MAX_SECONDS * 1000);
    });

    it('gives an access token that is an ordinary agent token, with the roles of the moment', async () => {
      const session = await opened();
      expect((await whoAmI(session.accessToken).expect(200)).body).toEqual({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], teamIds: [] });
    });

    it('stores only the hash of the refresh token', async () => {
      const session = await opened();
      const raw = JSON.stringify(await directory().collection(DIRECTORY_COLLECTIONS.agentSessions).find().toArray());
      expect(raw).not.toContain(session.refreshToken);
      expect(raw).not.toContain(session.refreshToken.slice('tsr_'.length));
    });

    it('is refused with the one generic 401 for anything that is not a provider token of an active agent: a customer token, an API key, a refresh token, garbage', async () => {
      const now = Math.floor(clock.now().getTime() / 1000);
      const customer = await new SignJWT({ iss: 'tasuke', aud: 'tasuke-contact', sub: agentId, iat: now, exp: now + 60 }).setProtectedHeader({ alg: 'EdDSA', kid: KEY_ID }).sign(createPrivateKey(tasukePem));
      const existing = await opened();
      const bodies = [];
      for (const token of [customer, `tsk_${'a'.repeat(16)}_${'b'.repeat(43)}`, existing.refreshToken, existing.accessToken, await externalToken({ sub: 'nobody-linked' }), 'garbage']) {
        const res = await open(token).then((r) => r);
        expect(res.status).toBe(401);
        bodies.push(JSON.stringify(problemDetailsSchema.parse(res.body)));
      }
      expect(new Set(bodies).size).toBe(1);
    });

    it('is refused for an agent that was deactivated', async () => {
      expectOk(await testApp.get(DeactivateAgent).execute({ actor: admin, agentId }));
      await open().then((res) => expect(res.status).toBe(401));
    });

    it('logs a refused opening under its own keys, not the exchange\'s, so an operator can tell the two doors apart', async () => {
      await open('garbage').then((res) => expect(res.status).toBe(401));
      expect(lines).toContain('session_open_failed reason=MALFORMED_TOKEN');
      await open(await externalToken({ sub: 'nobody-linked' })).then((res) => expect(res.status).toBe(401));
      expect(lines).toContain('session_open_failed reason=AGENT_UNAVAILABLE provider=google');
      expect(lines.filter((line) => line.startsWith('token_exchange'))).toEqual([]);
      await http.post('/v1/auth/exchange').send({ subjectToken: 'garbage' }).expect(401);
      expect(lines).toContain('token_exchange_failed reason=MALFORMED_TOKEN');
    });

    it('answers the session even when giving the address unit back fails after it was stored', async () => {
      vi.spyOn(addressBudget, 'refund').mockRejectedValueOnce(new Error('the shared store is down'));
      const res = await open();
      expect(res.status).toBe(201);
      const session = agentSessionSchema.parse(res.body);
      await refresh(session.refreshToken).expect(200);
      expect(lines).toContain('address_brake_refund_failed');
    });

    it('validates the body', async () => {
      const res = await http.post('/v1/auth/sessions').send({}).expect(422);
      expect(validationProblemDetailsSchema.parse(res.body).code).toBe('VALIDATION_FAILED');
    });

    it('keeps the exchange as it was: an access token and no refresh token', async () => {
      const res = await http.post('/v1/auth/exchange').send({ subjectToken: await externalToken() }).expect(200);
      expect(res.body).toEqual({ accessToken: expect.any(String), tokenType: 'Bearer', expiresIn: 900 });
    });
  });

  // A8: a provider token is a bearer credential. The API makes it work once and keeps its life short, per provider, on both doors.
  describe('single use and short life of the provider token', () => {
    const exchange = (token: string) => http.post('/v1/auth/exchange').send({ subjectToken: token });
    const stored = async (): Promise<string> => JSON.stringify(await directory().collection('agent_used_tokens').find().toArray());

    it('opens a session once with a token and refuses the same token again, as a replay, with the generic 401', async () => {
      const jti = 'the-jti-of-this-test';
      const token = await externalToken({ jti });
      expect((await open(token)).status).toBe(201);
      const replay = await open(token);
      expect(replay.status).toBe(401);
      expect(problemDetailsSchema.parse(replay.body)).toMatchObject({ code: 'AUTHENTICATION_FAILED', detail: 'Authentication failed' });
      expect(lines).toContain('session_open_failed reason=TOKEN_REPLAYED provider=google');
      expect(await directory().collection(DIRECTORY_COLLECTIONS.agentSessions).countDocuments()).toBe(1);
      expect([...lines, await stored(), JSON.stringify(replay.body)].join('\n')).not.toContain(jti);
    });

    it('exchanges a token once and refuses the same token again', async () => {
      const token = await externalToken();
      await exchange(token).expect(200);
      expect((await exchange(token)).status).toBe(401);
      expect(lines).toContain('token_exchange_failed reason=TOKEN_REPLAYED provider=google');
    });

    it('counts one use across both doors: a token exchanged cannot open a session, nor the other way round', async () => {
      const first = await externalToken();
      await exchange(first).expect(200);
      expect((await open(first)).status).toBe(401);
      const second = await externalToken();
      expect((await open(second)).status).toBe(201);
      await exchange(second).expect(401);
    });

    it('lets exactly one of two simultaneous presentations of a token through, on the shared store', async () => {
      const token = await externalToken();
      const results = await Promise.all([open(token), open(token), open(token)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 401, 401]);
      expect(await directory().collection(DIRECTORY_COLLECTIONS.agentSessions).countDocuments()).toBe(1);
    });

    it('refuses a token that lives longer than a minute, on both doors, and one without iat or jti', async () => {
      const now = Math.floor(clock.now().getTime() / 1000);
      const long = await externalToken({ exp: now + 61 });
      expect((await open(long)).status).toBe(401);
      expect(lines).toContain('session_open_failed reason=TOKEN_TOO_LONG_LIVED');
      expect((await exchange(await externalToken({ exp: now + 3600 }))).status).toBe(401);
      expect(lines).toContain('token_exchange_failed reason=TOKEN_TOO_LONG_LIVED');
      expect((await open(await externalToken({ iat: undefined }))).status).toBe(401);
      expect((await open(await externalToken({ jti: undefined }))).status).toBe(401);
      expect(lines).toContain('session_open_failed reason=INVALID_CLAIMS');
      expect(await directory().collection(DIRECTORY_COLLECTIONS.agentSessions).countDocuments()).toBe(0);
    });

    it('accepts, from a provider configured with requireJti false and an hour of life, a token without jti', async () => {
      expectOk(await testApp.get(LinkAgentIdentity).execute({ actor: admin, agentId, provider: 'oidc', subject: SUBJECT }));
      const now = Math.floor(clock.now().getTime() / 1000);
      const idToken = await externalToken({ iss: OIDC_ISSUER, jti: undefined, exp: now + 3600 });
      expect((await open(idToken)).status).toBe(201);
      expect((await open(idToken)).status).toBe(201); // nothing identifies it: its life is the only guard
      expect((await open(await externalToken({ iss: OIDC_ISSUER, jti: undefined, exp: now + 3601 }))).status).toBe(401);
    });

    it('forgets a used token once it could no longer verify: the row has an expiry for the TTL index', async () => {
      await open();
      const rows = await directory().collection('agent_used_tokens').find().toArray();
      expect(rows).toHaveLength(1);
      expect((rows[0]?.['expiresAt'] as Date).getTime()).toBeGreaterThanOrEqual(clock.now().getTime() + 60_000);
    });
  });

  describe('refreshing', () => {
    it('rotates: a new access token and a new refresh token, and the end of the session does not move', async () => {
      const first = await opened();
      clock.advance({ minutes: 14 });
      const res = await refresh(first.refreshToken).expect(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const next = agentSessionSchema.parse(res.body);
      expect(next.refreshToken).not.toBe(first.refreshToken);
      expect(next.sessionExpiresAt).toBe(first.sessionExpiresAt);
      expect((await whoAmI(next.accessToken).expect(200)).body).toMatchObject({ agentId });
    });

    it('takes the roles of the moment: a role granted after the session opened is in the actor of the new access token', async () => {
      const first = await opened();
      expect((await whoAmI(first.accessToken).expect(200)).body).toMatchObject({ tenantAdmin: false });
      expectOk(await testApp.get(SetTenantAdmin).execute({ actor: admin, agentId, tenantAdmin: true }));
      const next = await refreshed(first.refreshToken);
      expect((await whoAmI(next.accessToken).expect(200)).body).toMatchObject({ agentId, tenantAdmin: true });
    });

    it('revokes the whole session when a retired token comes back after the grace window, and the current token dies with it', async () => {
      const first = await opened();
      const second = await refreshed(first.refreshToken);
      clock.advance({ seconds: GRACE_SECONDS + 1 });
      const reuse = await refresh(first.refreshToken).expect(401);
      expect(problemDetailsSchema.parse(reuse.body)).toMatchObject({ code: 'AUTHENTICATION_FAILED', detail: 'Authentication failed' });
      await refresh(second.refreshToken).expect(401);
      expect(lines).toContain('session_refresh_failed reason=SESSION_REUSED');
    });

    // R4 revised (ADR-0040, second modification): the answer of a refresh can be lost, and a slow original can finish after its retry. The successor of a token is derived from a server
    // secret, so repeating a refresh inside the grace window gives the SAME pair and changes nothing.
    it('answers a lost refresh repeated with the same token with the same refresh token, and the session goes on', async () => {
      const first = await opened();
      const lost = await refreshed(first.refreshToken); // the answer never reached the BFF
      clock.advance({ seconds: GRACE_SECONDS });
      const retry = await refreshed(first.refreshToken);
      expect(retry.refreshToken).toBe(lost.refreshToken);
      expect((await whoAmI(retry.accessToken).expect(200)).body).toMatchObject({ agentId });
      await refresh(retry.refreshToken).expect(200);
      expect(lines.filter((line) => line.startsWith('session_refresh_failed'))).toEqual([]);
      const stored = (await directory().collection(DIRECTORY_COLLECTIONS.agentSessions).find().toArray())[0];
      expect(stored?.['retiredHashes']).toEqual([hashOf(first.refreshToken), hashOf(retry.refreshToken)]); // two rotations in all (the retry changed nothing), not three
    });

    it('answers a slow original and its retry, which overlap, with one and the same pair, and revokes nothing', async () => {
      const first = await opened();
      const [original, retry] = await Promise.all([refresh(first.refreshToken), refresh(first.refreshToken)]);
      expect([original.status, retry.status]).toEqual([200, 200]);
      const [a, b] = [agentSessionSchema.parse(original.body), agentSessionSchema.parse(retry.body)];
      expect(a.refreshToken).toBe(b.refreshToken);
      const stored = (await directory().collection(DIRECTORY_COLLECTIONS.agentSessions).find().toArray())[0];
      expect(stored?.['revokedAt']).toBeNull();
      expect(stored?.['tokenHash']).toBe(hashOf(a.refreshToken));
      expect(stored?.['retiredHashes']).toEqual([hashOf(first.refreshToken)]);
      await refresh(a.refreshToken).expect(200); // the chain the BFF stored is the live one
      expect(await connection().collection('outbox').countDocuments({ type: 'identity.agent-session-revoked' })).toBe(0); // no false theft audit
    });

    it('gives a holder of the just-retired token the pair the owner holds, for the window only: after it, that token is reuse and revokes the session', async () => {
      const first = await opened();
      const owner = await refreshed(first.refreshToken);
      const holder = await refreshed(first.refreshToken);
      expect(holder.refreshToken).toBe(owner.refreshToken); // the same 30 seconds of exposure as ever, and no forked chain
      clock.advance({ seconds: GRACE_SECONDS + 1 });
      await refresh(first.refreshToken).expect(401);
      expect(lines).toContain('session_refresh_failed reason=SESSION_REUSED');
      await vi.waitFor(async () => expect(await connection().collection('outbox').countDocuments({ type: 'identity.agent-session-revoked', 'payload.reason': 'REUSE_DETECTED' })).toBe(1));
    });

    it('never accepts a token older than the one retired last, even inside the window', async () => {
      const first = await opened();
      const second = await refreshed(first.refreshToken);
      await refreshed(second.refreshToken);
      await refresh(first.refreshToken).expect(401);
      expect(lines).toContain('session_refresh_failed reason=SESSION_REUSED');
    });

    // A rotation that is committed must reach its caller: what happens after the save cannot turn it into an error.
    it('answers the new pair even when giving the address unit back fails after the rotation was committed', async () => {
      const first = await opened();
      vi.spyOn(addressBudget, 'refund').mockRejectedValueOnce(new Error('the shared store is down'));
      const res = await refresh(first.refreshToken);
      expect(res.status).toBe(200);
      const next = agentSessionSchema.parse(res.body);
      await refresh(next.refreshToken).expect(200); // the pair that was answered is the current one
      expect(lines).toContain('address_brake_refund_failed');
    });

    it('expires after the idle time without a refresh', async () => {
      const first = await opened();
      clock.advance({ seconds: IDLE_SECONDS });
      await refresh(first.refreshToken).expect(401);
      expect(lines).toContain('session_refresh_failed reason=SESSION_EXPIRED');
    });

    it('expires at the absolute cap, however recently it was refreshed', async () => {
      let current = (await opened()).refreshToken;
      for (let n = 0; n < 3; n += 1) {
        clock.advance({ minutes: 19 });
        current = (await refreshed(current)).refreshToken;
      }
      clock.advance({ minutes: 19 }); // 76 min > the hour of the cap, and never idle for 30
      await refresh(current).expect(401);
      expect(lines).toContain('session_refresh_failed reason=SESSION_EXPIRED');
    });

    it('is refused, and the session revoked, once the agent no longer holds the identity that opened it', async () => {
      const first = await opened();
      const repository = testApp.get<AgentRepository>(AGENT_REPOSITORY); // no use case unlinks an identity yet: the aggregate does, as a later one will
      const agent = (await repository.findById(agentId)).unwrap();
      expectOk(agent.unlinkIdentity({ provider: 'google', subject: SUBJECT }, { actor: admin, tenantId: admin.tenantId, now: clock.now(), correlationId: 'c', causationId: 'c', nextId: () => crypto.randomUUID() }));
      expectOk(await repository.save(agent));
      await whoAmI(first.accessToken).expect(200); // the access token it holds lives out its 15 minutes: only the agent's deactivation cuts it (ADR-0040)
      await refresh(first.refreshToken).expect(401);
      expect(lines).toContain('session_refresh_failed reason=AGENT_UNAVAILABLE provider=google');
      await vi.waitFor(async () => expect(await connection().collection('outbox').countDocuments({ type: 'identity.agent-session-revoked', 'payload.reason': 'AGENT_UNAVAILABLE' })).toBe(1));
    });

    it.each([['not shaped like a token', 'garbage'], ['shaped like one but unknown', `tsr_${'a'.repeat(43)}`]])('answers the generic 401 for a token that is %s', async (_, token) => {
      const res = await refresh(token).expect(401);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(problemDetailsSchema.parse(res.body)).toMatchObject({ status: 401, code: 'AUTHENTICATION_FAILED', detail: 'Authentication failed' });
    });

    it('refuses an access token as a refresh token, and a refresh token as an access token', async () => {
      const session = await opened();
      await refresh(session.accessToken).expect(401);
      await whoAmI(session.refreshToken).expect(401);
    });

    it('validates the body', async () => {
      await http.post('/v1/auth/sessions/refresh').send({}).expect(422);
    });
  });

  describe('deactivating the agent', () => {
    it('kills every session at once: the refresh fails and the trail names the reason', async () => {
      const [phone, laptop] = [await opened(), await opened()];
      expectOk(await testApp.get(DeactivateAgent).execute({ actor: admin, agentId }));
      await refresh(phone.refreshToken).expect(401);
      await refresh(laptop.refreshToken).expect(401);
      await vi.waitFor(async () => expect(await connection().collection('outbox').countDocuments({ type: 'identity.agent-session-revoked' })).toBe(2));
      const rows = await connection().collection('outbox').find({ type: 'identity.agent-session-revoked' }).toArray();
      expect(rows.map((r) => (r['payload'] as { reason: string }).reason)).toEqual(['AGENT_DEACTIVATED', 'AGENT_DEACTIVATED']);
    });
  });

  describe('logging out', () => {
    it('answers 204 and ends the session: the refresh token stops working', async () => {
      const session = await opened();
      const res = await logout(session.refreshToken);
      expect(res.status).toBe(204);
      expect(res.text).toBe('');
      await refresh(session.refreshToken).expect(401);
    });

    it('also ends the session with a retired token', async () => {
      const first = await opened();
      const second = await refreshed(first.refreshToken);
      await logout(first.refreshToken).expect(204);
      await refresh(second.refreshToken).expect(401);
    });

    it('answers 204 for a token that is unknown, malformed or of a session that is over, so it reveals nothing', async () => {
      const session = await opened();
      await logout(session.refreshToken).expect(204);
      for (const token of [session.refreshToken, `tsr_${'a'.repeat(43)}`, 'garbage']) await logout(token).expect(204);
    });

    it('validates the body', async () => {
      await http.post('/v1/auth/sessions/revocation').send({}).expect(422);
    });
  });

  describe('the audit trail: the start and the end of a session, never a refresh', () => {
    const entries = async () => (await connection().collection('outbox').find({ type: /^identity\.agent-session/ }).toArray()).map((row) => row['type'] as string);
    const everythingStored = async (): Promise<string> =>
      JSON.stringify([await connection().collection('outbox').find().toArray(), await connection().collection('audit_entries').find().toArray(), lines]);

    it('records the start, no refresh and the logout, with ids and facts only', async () => {
      const first = await opened();
      const second = await refreshed(first.refreshToken);
      const third = await refreshed(second.refreshToken);
      await logout(third.refreshToken).expect(204);
      expect(await entries()).toEqual(['identity.agent-session-started', 'identity.agent-session-revoked']);
      await vi.waitFor(async () => expect((await connection().collection('audit_entries').countDocuments({ eventType: /agent-session/ })).valueOf()).toBe(2));
      const stored = await everythingStored();
      for (const secret of [first.refreshToken, second.refreshToken, third.refreshToken, first.accessToken, SUBJECT, 'Ada Lovelace', 'ada@example']) expect(stored).not.toContain(secret);
      for (const secret of [first, second, third]) expect(stored).not.toContain(secret.refreshToken.slice('tsr_'.length));
    });

    it('records a reuse as a revocation with its reason, the system as the actor', async () => {
      const first = await opened();
      await refreshed(first.refreshToken);
      clock.advance({ seconds: GRACE_SECONDS + 1 });
      await refresh(first.refreshToken).expect(401);
      const revoked = await connection().collection('outbox').findOne({ type: 'identity.agent-session-revoked' });
      expect(revoked).toMatchObject({ payload: { agentId, reason: 'REUSE_DETECTED' }, actor: { type: 'SYSTEM' } });
    });
  });

  // ADR-0102 §4.2: the profile says when each identity last signed in, that is, opened a panel session; a refresh, an exchange or a link signs nobody in.
  describe('the last sign-in of each identity, on the profile', () => {
    const OIDC_SUBJECT = 'oidc-subject-must-never-leak';
    const profileOf = async (accessToken: string) => (await http.get('/v1/me/profile').set('Authorization', `Bearer ${accessToken}`).expect(200)).body as unknown;
    const lastSignIns = async (accessToken: string): Promise<Record<string, string | null | undefined>> =>
      Object.fromEntries(agentProfileSchema.parse(await profileOf(accessToken)).identities.map((identity) => [identity.provider, identity.lastSignInAt]));
    const oidcToken = () => externalToken({ iss: OIDC_ISSUER, sub: OIDC_SUBJECT, jti: undefined });
    const openedViaOidc = async (): Promise<Session> => {
      const res = await open(await oidcToken());
      expect(res.status).toBe(201);
      return agentSessionSchema.parse(res.body);
    };

    it('shows the instant a session opened with that identity, unchanged by a refresh, an exchange or a link', async () => {
      expectOk(await testApp.get(LinkAgentIdentity).execute({ actor: admin, agentId, provider: 'oidc', subject: OIDC_SUBJECT }));
      const signedInAt = clock.now().toISOString();
      const first = await opened();
      expect(await lastSignIns(first.accessToken)).toEqual({ google: signedInAt, oidc: null });
      clock.advance({ seconds: 300 });
      const renewed = await refreshed(first.refreshToken);
      await http.post('/v1/auth/exchange').send({ subjectToken: await oidcToken() }).expect(200); // an access token, no session
      expect(await lastSignIns(renewed.accessToken)).toEqual({ google: signedInAt, oidc: null });
      clock.advance({ seconds: 60 });
      const viaOidc = await openedViaOidc();
      expect(await lastSignIns(viaOidc.accessToken)).toEqual({ google: signedInAt, oidc: clock.now().toISOString() });
      const raw = JSON.stringify(await profileOf(viaOidc.accessToken));
      expect(raw).not.toContain(SUBJECT);
      expect(raw).not.toContain(OIDC_SUBJECT);
    });

    it('forgets the last sign-in of an identity once it is unlinked', async () => {
      expectOk(await testApp.get(LinkAgentIdentity).execute({ actor: admin, agentId, provider: 'oidc', subject: OIDC_SUBJECT }));
      await opened();
      const viaOidc = await openedViaOidc();
      expect(await connection().collection('agent_sign_ins').countDocuments()).toBe(2);
      await http.delete('/v1/me/identities/google').set('Authorization', `Bearer ${viaOidc.accessToken}`).expect(204);
      expect(Object.keys(await lastSignIns(viaOidc.accessToken))).toEqual(['oidc']);
      expect(await connection().collection('agent_sign_ins').find({}, { projection: { _id: 0, provider: 1 } }).toArray()).toEqual([{ provider: 'oidc' }]);
    });
  });

  describe('limits', () => {
    it('spends the address brake of the exchange on every attempt, gives the unit back on a success, and refuses past it with a 429 and a Retry-After', async () => {
      const first = await opened();
      for (let n = 0; n < ADDRESS_LIMIT; n += 1) await refresh('garbage').expect(401);
      const res = await refresh(first.refreshToken).expect(429);
      expect(problemDetailsSchema.parse(res.body)).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      await open().then((r) => expect(r.status).toBe(429)); // the same door as the exchange
      await logout(first.refreshToken).expect(429);
    });

    it('counts the refreshes of one session: past its budget, a 429 with a Retry-After, and another session is not affected', async () => {
      const [one, other] = [await opened(), await opened()];
      let current = one.refreshToken;
      for (let n = 0; n < REFRESH_LIMIT; n += 1) current = (await refreshed(current)).refreshToken;
      const res = await refresh(current).expect(429);
      expect(res.headers['retry-after']).toBeDefined();
      expect(lines).toContain('session_refresh_rate_limited scope=session');
      await refresh(other.refreshToken).expect(200);
      clock.advance({ seconds: WINDOW_SECONDS });
      await refresh(current).expect(200);
    });
  });
});

describe('agent sessions where the deployment configured no identity provider', () => {
  let testApp: TestApp;
  beforeAll(async () => {
    testApp = await createTestApp({ imports: [IdentityModule], agentAuth: { providers: [] } });
  });
  afterAll(async () => {
    await testApp.close();
  });

  it('answers 404 to opening and to refreshing: the feature does not exist there, which a 503 would hide as an outage', async () => {
    const http = request(testApp.app.getHttpServer());
    await http.post('/v1/auth/sessions').send({ subjectToken: 'x' }).expect(404);
    await http.post('/v1/auth/sessions/refresh').send({ refreshToken: `tsr_${'a'.repeat(43)}` }).expect(404);
    await http.post('/v1/auth/sessions/revocation').send({ refreshToken: `tsr_${'a'.repeat(43)}` }).expect(204);
  });
});

describe('the boot where sessions are served (a signing key exists) but the secret of their tokens is missing', () => {
  it('fails naming only AGENT_SESSION_TOKEN_SECRET: a deployment must not derive refresh tokens from nothing', async () => {
    const provider = { name: 'google', issuer: ISSUER, jwksUri: `${ISSUER}/jwks`, audience: 'tasuke-agent' } as const;
    let thrown: unknown;
    try {
      const app = await createTestApp({ agentAuth: { providers: [provider], tokenKey: { privateKeyPem: tasukePem, keyId: KEY_ID } }, agentSession: { tokenSecret: undefined } });
      await app.close();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toContain('AGENT_SESSION_TOKEN_SECRET');
    expect((thrown as Error).message).not.toMatch(/example\.test|MC4C/);
  });
  // ADR-0046: any organization may configure its providers at runtime, so sessions can be served wherever agent tokens can be signed, whatever the environment lists.
  it('fails too with the signing key and no provider in the environment', async () => {
    const failure = await createTestApp({ agentAuth: { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: KEY_ID } }, agentSession: { tokenSecret: undefined } }).then(
      (app) => app.close().then(() => undefined),
      (error: unknown) => error,
    );
    expect((failure as Error | undefined)?.message).toContain('AGENT_SESSION_TOKEN_SECRET');
  });

  it('boots without the secret where no agent token can be signed: no session exists there', async () => {
    const app = await createTestApp({ agentAuth: { providers: [] }, agentSession: { tokenSecret: undefined } });
    await app.close();
  });
});
