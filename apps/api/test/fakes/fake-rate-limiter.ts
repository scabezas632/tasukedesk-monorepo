import type { RateLimitDecision, RateLimiter } from '../../src/shared/application/rate-limiter.js';

/** The limiter of the tests that are not about limiting: it lets everyone through, so a file that exchanges many tokens is not stopped by a window that never ends on a fake clock. */
export class UnlimitedRateLimiter implements RateLimiter {
  consume(): Promise<RateLimitDecision> {
    return Promise.resolve({ allowed: true, retryAfterSeconds: 0 });
  }
}
