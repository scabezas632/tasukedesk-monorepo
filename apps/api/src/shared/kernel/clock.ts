/** Time port: never call `new Date()` or `Date.now()` in domain or application code. */
export interface Clock {
  now(): Date;
}
