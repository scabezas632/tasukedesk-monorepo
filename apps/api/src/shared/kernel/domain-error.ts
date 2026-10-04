/** Base of every expected business failure. Returned inside `Err`, never thrown (ADR-0014). */
export abstract class DomainError extends Error {
  /** Stable SCREAMING_SNAKE_CASE code: the contract with `TasukeApiError.code`. Never change it once released. */
  abstract readonly code: string;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

/** Optimistic concurrency conflict raised by repositories on a stale write. */
export class ConcurrencyError extends DomainError {
  readonly code = 'CONCURRENT_MODIFICATION';

  constructor(aggregate: string, id: string) {
    super(`${aggregate} ${id} was modified concurrently`);
  }
}
