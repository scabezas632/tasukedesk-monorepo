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
  consume(key: string): Promise<RateLimitDecision>;
  /** What `consume(key)` would answer right now, counting nothing: for a brake that is asked before a request is looked at and only counts the requests that turn out to be bad. */
  peek(key: string): Promise<RateLimitDecision>;
}
