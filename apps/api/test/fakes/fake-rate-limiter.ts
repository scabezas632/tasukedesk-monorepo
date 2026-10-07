import type { RateLimitDecision, RateLimiter } from '../../src/shared/application/rate-limiter.js';

/** A limiter for the tests of a caller of the port (no infrastructure in application tests): each key may consume `limit` times until `reset()`, then it is told to wait `retryAfterSeconds`. */
export class BudgetRateLimiter implements RateLimiter {
  private readonly counts = new Map<string, number>();

  constructor(
    private readonly limit: number,
    private readonly retryAfterSeconds = 60,
  ) {}

  reset(): void {
    this.counts.clear();
  }

  consume(key: string): Promise<RateLimitDecision> {
    const decision = this.peekOf(key);
    if (decision.allowed) this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
    return Promise.resolve(decision);
  }

  peek(key: string): Promise<RateLimitDecision> {
    return Promise.resolve(this.peekOf(key));
  }

  private peekOf(key: string): RateLimitDecision {
    return (this.counts.get(key) ?? 0) < this.limit ? { allowed: true, retryAfterSeconds: 0 } : { allowed: false, retryAfterSeconds: this.retryAfterSeconds };
  }
}

/** The limiter of the tests that are not about limiting: it lets everyone through, so a file that exchanges many tokens is not stopped by a window that never ends on a fake clock. */
export class UnlimitedRateLimiter implements RateLimiter {
  consume(): Promise<RateLimitDecision> {
    return Promise.resolve({ allowed: true, retryAfterSeconds: 0 });
  }

  peek(): Promise<RateLimitDecision> {
    return this.consume();
  }
}
