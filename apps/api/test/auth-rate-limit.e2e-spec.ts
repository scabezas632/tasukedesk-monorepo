import { generateKeyPairSync } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { problemDetailsSchema } from '@tasuke/contracts';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExternalIdentity, ExternalTokenVerifier } from '../src/identity/application/ports/agent-tokens.js';
import { AuthenticationFailedError } from '../src/identity/domain/identity.errors.js';
import { InMemoryRateLimiter } from '../src/shared/infrastructure/in-memory-rate-limiter.js';
import { Err, Ok } from '../src/shared/kernel/result.js';
import type { Result } from '../src/shared/kernel/result.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';

const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const LIMIT = 3;
const WINDOW_SECONDS = 60;

/** A provider that counts how many times it was asked: a refused request must not cost a verification (the key set may be fetched over the network). */
class CountingVerifier implements ExternalTokenVerifier {
  calls = 0;
  verify(): Promise<Result<ExternalIdentity, AuthenticationFailedError>> {
    this.calls += 1;
    return Promise.resolve(this.calls % 2 === 0 ? Err(new AuthenticationFailedError('BAD_SIGNATURE')) : Ok({ provider: 'google', subject: 'nobody' }));
  }
}

/**
 * The door of the token exchange counts its callers (ADR-0016, golden rule 10; docs/07): it is the one endpoint anyone can reach before authenticating, and each attempt
 * can cost a key set fetch, so a client that knocks too often gets a 429 with `Retry-After`, decided BEFORE the body is read or the token verified. The client is its address.
 */
describe('rate limit of the token exchange through the app: POST /v1/auth/exchange', () => {
  let testApp: TestApp;
  let clock: FakeClock;
  let http: ReturnType<typeof request>;
  let verifier: CountingVerifier;
  const lines: string[] = [];

  beforeAll(async () => {
    clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
    verifier = new CountingVerifier();
    testApp = await createTestApp({
      clock,
      ids: new FakeIdGenerator(),
      agentAuth: { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
      externalTokenVerifier: verifier,
      exchangeRateLimiter: new InMemoryRateLimiter(clock, { limit: LIMIT, windowSeconds: WINDOW_SECONDS, maxKeys: 100 }),
    });
    http = request(testApp.app.getHttpServer());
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

  const exchange = (body: unknown = { subjectToken: 'a.b.c' }) => http.post('/v1/auth/exchange').send(body as object);

  it('lets a client knock `limit` times in a window, whatever the outcome, and answers the next with a 429 problem and a Retry-After', async () => {
    for (let i = 0; i < LIMIT; i += 1) expect([401, 200]).toContain((await exchange()).status); // each one is verified, and counts, whether it works or not
    const res = await exchange().expect(429);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(res.body)).toMatchObject({ status: 429, code: 'RATE_LIMITED', title: 'Too many requests', detail: 'Too many requests', instance: '/v1/auth/exchange' });
    expect(res.headers['retry-after']).toBe(String(WINDOW_SECONDS));
  });

  it('says how long to wait: what is left of the window of that client', async () => {
    for (let i = 0; i < LIMIT; i += 1) await exchange();
    clock.advance({ seconds: 20 });
    expect((await exchange().expect(429)).headers['retry-after']).toBe('40');
  });

  it('is decided before anything else: a refused request is not verified, and its body is not even read (a body that is not valid is still a 429)', async () => {
    for (let i = 0; i < LIMIT; i += 1) await exchange();
    const verified = verifier.calls;
    await exchange().expect(429);
    await exchange({}).expect(429); // not a 422: the door is shut before the body is looked at
    await exchange({ subjectToken: 42 }).expect(429);
    expect(verifier.calls).toBe(verified);
  });

  it('lets the client in again when the window is over', async () => {
    for (let i = 0; i < LIMIT; i += 1) await exchange();
    await exchange().expect(429);
    clock.advance({ seconds: WINDOW_SECONDS });
    expect([401, 200]).toContain((await exchange()).status);
  });

  it('limits the exchange and nothing else: the other routes of the same client are not counted', async () => {
    for (let i = 0; i < LIMIT + 2; i += 1) await http.get('/v1/health').expect(200);
    expect([401, 200]).toContain((await exchange()).status);
  });

  // Golden rule 7: the client is an address, which is personal data. It decides who is counted and is never repeated: not in the problem, not in a log line.
  it('names nobody: neither the problem nor the log carries an address or the token', async () => {
    const token = 'secret.exchange.token';
    for (let i = 0; i < LIMIT; i += 1) await exchange({ subjectToken: token });
    const res = await exchange({ subjectToken: token }).expect(429);
    const everything = JSON.stringify([res.body, lines]);
    expect(everything).not.toMatch(/127\.0\.0\.1|::1|ffff|secret\.exchange\.token/i);
    expect(lines.some((line) => line.includes('token_exchange_rate_limited'))).toBe(true); // a constant event, so an operator can tell
  });
});
