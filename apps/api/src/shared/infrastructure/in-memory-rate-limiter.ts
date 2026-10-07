import type { RateLimitDecision, RateLimiter } from '../application/rate-limiter.js';
import type { Clock } from '../kernel/clock.js';

export interface InMemoryRateLimiterOptions {
  /** Requests a client may make in one window. */
  readonly limit: number;
  /** Length of the window, in whole seconds. */
  readonly windowSeconds: number;
  /** The most clients the table holds: anyone can come from a new address, so it is bounded. */
  readonly maxKeys: number;
}

interface Window {
  count: number;
  /** Epoch milliseconds at which the window of this client is over. */
  endsAt: number;
}

/** The refusal of a client whose window is spent: the seconds left of it, rounded up and never 0. */
const refusal = (window: Window, now: number): RateLimitDecision => ({ allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((window.endsAt - now) / 1000)) });

/**
 * A fixed window per client, kept in this process: `limit` requests in each window of `windowSeconds`, counted from the client's FIRST request of the window. The window is
 * not extended by requests that were refused, so a client that keeps knocking waits no longer than one that stopped. Honest limits of the design: a client may spend `limit`
 * at the end of a window and `limit` more at the start of the next (twice the limit in a short time at most), and each replica of the API counts on its own (N replicas let
 * through N times the limit); a store shared by the replicas is a decision of the deployment and an adapter of the same port.
 *
 * The table is bounded (`maxKeys`): when it is full the clients whose window is over are dropped first, and if every client is alive the oldest is forgotten. So a flood from
 * many addresses cannot make the process grow, at the price that a limiter that is flooded forgets the clients it was counting. Time comes from the injected `Clock`.
 */
export class InMemoryRateLimiter implements RateLimiter {
  /** Insertion order is age: a client that starts a new window is reinserted, so the first key is the oldest window. */
  private readonly windows = new Map<string, Window>();

  constructor(
    private readonly clock: Clock,
    private readonly options: InMemoryRateLimiterOptions,
  ) {
    if (!Number.isSafeInteger(options.limit) || options.limit < 1) throw new RangeError('The limit of a rate limiter is a whole number of at least 1');
    if (!Number.isSafeInteger(options.windowSeconds) || options.windowSeconds < 1) throw new RangeError('The window of a rate limiter is a whole number of seconds, at least 1');
    if (!Number.isSafeInteger(options.maxKeys) || options.maxKeys < 1) throw new RangeError('A rate limiter holds at least one client');
  }

  /** How many clients are being counted. */
  get size(): number {
    return this.windows.size;
  }

  refund(key: string): Promise<void> {
    const current = this.windows.get(key);
    if (current !== undefined && this.clock.now().getTime() < current.endsAt && current.count > 0) current.count -= 1;
    return Promise.resolve();
  }

  /** Synchronous up to the returned promise: the check and the count are one step, so concurrent callers cannot interleave between them. */
  consume(key: string): Promise<RateLimitDecision> {
    const now = this.clock.now().getTime();
    const current = this.windows.get(key);
    if (current !== undefined && now < current.endsAt) {
      if (current.count >= this.options.limit) return Promise.resolve(refusal(current, now));
      current.count += 1;
      return Promise.resolve({ allowed: true, retryAfterSeconds: 0 });
    }
    this.windows.delete(key); // a window that is over: the client starts again, as the newest
    this.makeRoom(now);
    this.windows.set(key, { count: 1, endsAt: now + this.options.windowSeconds * 1000 });
    return Promise.resolve({ allowed: true, retryAfterSeconds: 0 });
  }

  private makeRoom(now: number): void {
    if (this.windows.size < this.options.maxKeys) return;
    for (const [key, window] of this.windows) if (now >= window.endsAt) this.windows.delete(key);
    while (this.windows.size >= this.options.maxKeys) {
      const oldest = this.windows.keys().next();
      if (oldest.done === true) return;
      this.windows.delete(oldest.value);
    }
  }
}
