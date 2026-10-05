import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { InMemoryRateLimiter } from '../../../shared/infrastructure/in-memory-rate-limiter.js';
import { EXCHANGE_RATE_LIMIT } from '../exchange-rate-limit.js';

/** The numbers docs/07 and the auth skill state for the token exchange: this is the gate between them and the code the module builds. */
describe('the rate limit of the token exchange (docs/07)', () => {
  it('is 60 requests per 60 seconds per client, and a client past it waits for the rest of the window', async () => {
    expect(EXCHANGE_RATE_LIMIT).toEqual({ limit: 60, windowSeconds: 60, maxKeys: 10_000 });
    const clock = new FakeClock();
    const limiter = new InMemoryRateLimiter(clock, EXCHANGE_RATE_LIMIT); // it builds: the module would fail at boot otherwise
    for (let i = 0; i < 60; i += 1) expect((await limiter.consume('client')).allowed).toBe(true);
    expect(await limiter.consume('client')).toEqual({ allowed: false, retryAfterSeconds: 60 });
  });
});
