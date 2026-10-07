export interface RateLimitDecision {
  readonly allowed: boolean;
  /** Whole seconds until the client may try again: 0 when it was allowed, at least 1 when it was not. */
  readonly retryAfterSeconds: number;
}

/**
 * Application port: how many times a client may knock. One call counts one request of `key` (the client, as the adapter that asks defines it) and says whether it may go on.
 * Where the counts live (this process, or a store shared by every replica) is the adapter's business and a decision of the deployment, not of the caller: asynchronous so
 * that a shared store can implement it without changing the callers.
 */
export interface RateLimiter {
  /** Decides and counts in ONE step, so a burst of requests that start together cannot get past the limit between a check and a count. */
  consume(key: string): Promise<RateLimitDecision>;
  /**
   * Gives back one unit that `consume(key)` spent, for a caller that spends up front and returns the unit once the request proves to be a good one. It only touches the window
   * that is open now (a unit of a window that is over is gone with it), never takes the count below zero and never moves the end of the window.
   */
  refund(key: string): Promise<void>;
}
