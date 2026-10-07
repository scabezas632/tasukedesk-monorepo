import { generateKeyPairSync } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { problemDetailsSchema } from '@tasuke/contracts';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import type { ExternalIdentity, ExternalTokenVerifier } from '../src/identity/application/ports/agent-tokens.js';
import { AuthenticationFailedError } from '../src/identity/domain/identity.errors.js';
import { InMemoryRateLimiter } from '../src/shared/infrastructure/in-memory-rate-limiter.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { Err, Ok } from '../src/shared/kernel/result.js';
import type { Result } from '../src/shared/kernel/result.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';

const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const IDENTITY_LIMIT = 3;
const ADDRESS_LIMIT = 4;
const WINDOW_SECONDS = 60;
const admin = { type: 'AGENT', agentId: '00000000-0000-7000-8000-00000000ad01', platformAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;

/** The provider of the test: `agent:<name>` is a token of that subject, anything else does not verify. It counts how many times it was asked (a verification can cost a key set fetch). */
class NamedVerifier implements ExternalTokenVerifier {
  calls = 0;
  verify(token: string): Promise<Result<ExternalIdentity, AuthenticationFailedError>> {
    this.calls += 1;
    return Promise.resolve(token.startsWith('agent:') ? Ok({ provider: 'google', subject: token.slice('agent:'.length) }) : Err(new AuthenticationFailedError('BAD_SIGNATURE')));
  }
}

/**
 * The limits of the token exchange (ADR-0016, golden rule 10; docs/07). The caller is a server (the panel BFF): every login of every agent comes from ONE address, so the budget
 * that matters is the verified identity's (provider + subject), counted after the provider vouched for it. The address only brakes garbage: it counts the attempts whose
 * token did not verify, and it is decided before the token is verified.
 */
describe('limits of the token exchange through the app: POST /v1/auth/exchange', () => {
  let testApp: TestApp;
  let clock: FakeClock;
  let http: ReturnType<typeof request>;
  let verifier: NamedVerifier;
  const lines: string[] = [];

  beforeAll(async () => {
    clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
    verifier = new NamedVerifier();
    testApp = await createTestApp({
      clock,
      ids: new FakeIdGenerator(),
      agentAuth: { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
      externalTokenVerifier: verifier,
      exchangeRateLimiter: new InMemoryRateLimiter(clock, { limit: ADDRESS_LIMIT, windowSeconds: WINDOW_SECONDS, maxKeys: 100 }),
      exchangeIdentityRateLimiter: new InMemoryRateLimiter(clock, { limit: IDENTITY_LIMIT, windowSeconds: WINDOW_SECONDS, maxKeys: 100 }),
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
    for (let i = 0; i < ADDRESS_LIMIT; i += 1) await exchange('garbage.secret.token').expect(401);
    const addressRefusal = await exchange('garbage.secret.token').expect(429);
    const everything = JSON.stringify([identityRefusal.body, addressRefusal.body, lines]);
    expect(everything).not.toMatch(/127\.0\.0\.1|::1|ffff|secret-subject|secret\.token/i);
    expect(lines.some((line) => line.includes('token_exchange_rate_limited scope=identity'))).toBe(true); // constant events, so an operator can tell which door shut
    expect(lines.some((line) => line.includes('token_exchange_rate_limited scope=address'))).toBe(true);
  });
});
