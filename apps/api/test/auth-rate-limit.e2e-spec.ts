import { generateKeyPairSync } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { problemDetailsSchema } from '@tasuke/contracts';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import type { ExternalIdentity, ExternalTokenVerifier } from '../src/identity/application/ports/agent-tokens.js';
import { AuthenticationFailedError, IdentityProviderUnavailableError } from '../src/identity/domain/identity.errors.js';
import { InMemoryRateLimiter } from '../src/shared/infrastructure/in-memory-rate-limiter.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { Err, Ok } from '../src/shared/kernel/result.js';
import type { Result } from '../src/shared/kernel/result.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const IDENTITY_LIMIT = 3;
const ADDRESS_LIMIT = 4;
const OPTIONS_LIMIT = 3;
const WINDOW_SECONDS = 60;
const admin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;

/** The provider of the test: `agent:<name>` is a token of that subject, anything else does not verify. It counts how many times it was asked (a verification can cost a key set fetch). */
class NamedVerifier implements ExternalTokenVerifier {
  calls = 0;
  /** While set, every verification waits for it: a burst of requests can be held in flight together. */
  gate: Promise<void> | undefined;
  async verify(token: string): Promise<Result<ExternalIdentity, AuthenticationFailedError | IdentityProviderUnavailableError>> {
    this.calls += 1;
    await this.gate;
    if (token.startsWith('down:')) return Err(new IdentityProviderUnavailableError('google', 'JWKS_TIMEOUT'));
    return token.startsWith('agent:') ? Ok({ provider: 'google', subject: token.slice('agent:'.length) }) : Err(new AuthenticationFailedError('BAD_SIGNATURE'));
  }
}

/**
 * The limits of the token exchange (ADR-0016, golden rule 10; docs/07). The caller is a server (the panel BFF): every login of every agent comes from ONE address, so the budget
 * that matters is the verified identity's (provider + subject), counted after the provider vouched for it. The address only brakes: it spends one unit per attempt BEFORE the
 * token is verified and gives it back only when a token was issued, so garbage, provider outages and verified non-agents count and a login never does.
 */
describe('limits of the token exchange through the app: POST /v1/auth/exchange', () => {
  let testApp: TestApp;
  let clock: FakeClock;
  let http: ReturnType<typeof request>;
  let verifier: NamedVerifier;
  const lines: string[] = [];

  beforeAll(async () => {
    clock = new FakeClock(TTL_SAFE_EPOCH);
    verifier = new NamedVerifier();
    testApp = await createTestApp({
      clock,
      ids: new FakeIdGenerator(),
      agentAuth: { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
      externalTokenVerifier: verifier,
      exchangeAddressRateLimiter: new InMemoryRateLimiter(clock, { limit: ADDRESS_LIMIT, windowSeconds: WINDOW_SECONDS, maxKeys: 100 }),
      exchangeIdentityRateLimiter: new InMemoryRateLimiter(clock, { limit: IDENTITY_LIMIT, windowSeconds: WINDOW_SECONDS, maxKeys: 100 }),
      signInOptionsRateLimiter: new InMemoryRateLimiter(clock, { limit: OPTIONS_LIMIT, windowSeconds: WINDOW_SECONDS, maxKeys: 100 }),
    });
    http = request(testApp.app.getHttpServer());
    for (const name of ['ada', 'grace', 'alan', 'edsger', 'barbara', 'donald', 'linus', 'margaret']) {
      const { agentId } = expectOk(await testApp.get(RegisterAgent).execute({ actor: admin, displayName: name }));
      expectOk(await testApp.get(LinkAgentIdentity).execute({ actor: admin, agentId, provider: 'google', subject: name }));
    }
  });
  afterAll(async () => {
    await testApp.close();
  });
  beforeEach(() => {
    clock.advance({ seconds: WINDOW_SECONDS + 1 }); // every test starts in a window of its own
    verifier.calls = 0;
    lines.length = 0;
    const record = (message: unknown): void => void lines.push(String(message));
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) vi.spyOn(Logger.prototype, level).mockImplementation(record);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const exchange = (subjectToken: unknown = 'agent:ada') => http.post('/v1/auth/exchange').send({ subjectToken });

  it('lets many distinct agents behind one address all log in: the address does not count the tokens that verify', async () => {
    for (const name of ['ada', 'grace', 'alan', 'edsger', 'barbara', 'donald', 'linus', 'margaret']) await exchange(`agent:${name}`).expect(200); // 8 agents, a coarse limit of 4
    for (const name of ['ada', 'grace']) await exchange(`agent:${name}`).expect(200); // and again: each has its own budget
  });

  it('refuses one identity that spent its budget with a 429 problem and a Retry-After, and no other agent notices', async () => {
    for (let i = 0; i < IDENTITY_LIMIT; i += 1) await exchange('agent:ada').expect(200);
    clock.advance({ seconds: 20 });
    const res = await exchange('agent:ada').expect(429);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(res.body)).toMatchObject({ status: 429, code: 'RATE_LIMITED', title: 'Too many requests', detail: 'Too many requests', instance: '/v1/auth/exchange' });
    expect(res.headers['retry-after']).toBe(String(WINDOW_SECONDS - 20));
    await exchange('agent:grace').expect(200);
  });

  it('counts an identity that no active agent holds as well, so a stranger with a valid provider account cannot knock without limit', async () => {
    for (let i = 0; i < IDENTITY_LIMIT; i += 1) await exchange('agent:stranger').expect(401);
    await exchange('agent:stranger').expect(429);
  });

  it('lets the identity in again when its window is over', async () => {
    for (let i = 0; i < IDENTITY_LIMIT; i += 1) await exchange('agent:ada').expect(200);
    await exchange('agent:ada').expect(429);
    clock.advance({ seconds: WINDOW_SECONDS });
    await exchange('agent:ada').expect(200);
  });

  it('brakes garbage from one address with the coarse limit: unverifiable tokens count, and the next knock is a 429 that is not even verified', async () => {
    for (let i = 0; i < ADDRESS_LIMIT; i += 1) await exchange('garbage').expect(401);
    const verified = verifier.calls;
    const res = await exchange('garbage').expect(429);
    expect(problemDetailsSchema.parse(res.body)).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
    expect(res.headers['retry-after']).toBe(String(WINDOW_SECONDS));
    await exchange({}).expect(429); // not a 422: the door is shut before the body is validated
    await exchange(42).expect(429);
    expect(verifier.calls).toBe(verified);
  });

  it('counts a provider outage (503) against the address too, so a flood that makes the provider fetch keys is braked', async () => {
    for (let i = 0; i < ADDRESS_LIMIT; i += 1) await exchange('down:jwks').expect(503);
    await exchange('down:jwks').expect(429);
  });

  it('counts a verified identity that no active agent holds against the address, with a distinct stranger each time', async () => {
    for (let i = 0; i < ADDRESS_LIMIT; i += 1) await exchange(`agent:stranger-${i}`).expect(401);
    await exchange('agent:stranger-x').expect(429);
  });

  it('spends the allowance only on what is not a login: successful logins in between give their unit back', async () => {
    for (let i = 0; i < ADDRESS_LIMIT - 1; i += 1) await exchange('garbage').expect(401);
    for (const name of ['ada', 'grace', 'alan', 'edsger', 'barbara', 'donald', 'linus', 'margaret']) await exchange(`agent:${name}`).expect(200);
    await exchange('garbage').expect(401); // the last unit
    await exchange('agent:ada').expect(429); // even an agent meets the shut door: the brake is decided before the token is looked at
  });

  it('cannot be outrun by a concurrent burst: attempts in flight together are counted when they arrive, not when they are answered', async () => {
    let release: () => void = () => undefined;
    verifier.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const burst = Array.from({ length: ADDRESS_LIMIT + 8 }, () => exchange('garbage').then((res) => res.status));
    await vi.waitFor(() => expect(verifier.calls).toBeGreaterThanOrEqual(ADDRESS_LIMIT)); // the admitted ones are held at the verifier
    release();
    const statuses = await Promise.all(burst);
    verifier.gate = undefined;
    expect(verifier.calls).toBe(ADDRESS_LIMIT);
    expect(statuses.filter((status) => status === 401)).toHaveLength(ADDRESS_LIMIT);
    expect(statuses.filter((status) => status === 429)).toHaveLength(8);
  });

  it('lets the address knock again when its window is over', async () => {
    for (let i = 0; i < ADDRESS_LIMIT; i += 1) await exchange('garbage').expect(401);
    await exchange('garbage').expect(429);
    clock.advance({ seconds: WINDOW_SECONDS });
    await exchange('garbage').expect(401);
  });

  it('limits the exchange and nothing else: the other routes of the same client are not counted', async () => {
    for (let i = 0; i < ADDRESS_LIMIT + 2; i += 1) await http.get('/v1/health').expect(200);
    await exchange('garbage').expect(401);
  });

  // Golden rule 7: the address and the subject are personal data. They decide who is counted and are never repeated: not in the problem, not in a log line.
  it('names nobody: neither the problem nor the log carries an address, a subject or the token', async () => {
    for (let i = 0; i < IDENTITY_LIMIT; i += 1) await exchange('agent:secret-subject').expect(401);
    const identityRefusal = await exchange('agent:secret-subject').expect(429);
    clock.advance({ seconds: WINDOW_SECONDS + 1 }); // the attempts above counted against the address too: the address part gets a window of its own
    for (let i = 0; i < ADDRESS_LIMIT; i += 1) await exchange('garbage.secret.token').expect(401);
    const addressRefusal = await exchange('garbage.secret.token').expect(429);
    const everything = JSON.stringify([identityRefusal.body, addressRefusal.body, lines]);
    expect(everything).not.toMatch(/127\.0\.0\.1|::1|ffff|secret-subject|secret\.token/i);
    expect(lines.some((line) => line.includes('token_exchange_rate_limited scope=identity'))).toBe(true); // constant events, so an operator can tell which door shut
    expect(lines.some((line) => line.includes('token_exchange_rate_limited scope=address'))).toBe(true);
  });

  // F67: the login page reads its options through the panel's server, the same address every sign-in comes from. Its loads have a limit of their own and never spend
  // the sign-in brake, and the other way round.
  describe('the sign-in options (F67)', () => {
    const options = () => http.get('/v1/auth/sign-in-options');

    it('keeps answering the login page when the sign-in brake of the address is shut', async () => {
      for (let i = 0; i < ADDRESS_LIMIT; i += 1) await exchange('garbage').expect(401);
      await exchange('garbage').expect(429);
      await options().expect(200);
    });

    it('never spends the sign-in brake: many loads of the login page leave every unit of it', async () => {
      for (let i = 0; i < OPTIONS_LIMIT; i += 1) await options().expect(200);
      for (let i = 0; i < ADDRESS_LIMIT; i += 1) await exchange('garbage').expect(401);
      await exchange('garbage').expect(429);
    });

    it('has a limit of its own: a flood of loads is a 429 with Retry-After, and sign-in is not touched', async () => {
      for (let i = 0; i < OPTIONS_LIMIT; i += 1) await options().expect(200);
      const res = await options().expect(429);
      expect(problemDetailsSchema.parse(res.body)).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
      expect(res.headers['retry-after']).toBe(String(WINDOW_SECONDS));
      await exchange('agent:ada').expect(200);
    });
  });
});
