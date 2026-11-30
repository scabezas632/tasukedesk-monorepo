import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { LinearConnection } from './linear-connection.js';

/** `linear_connections` (ADR-0124 §1): the one Linear connection of the organization of the context, if it has one. */
export interface LinearConnectionRepository {
  find(): Promise<Option<LinearConnection>>;
  /**
   * Writes the connection with its events (ADR-0021), conditional on the version it was loaded with. A stale write, or a second connection of the
   * organization (a unique index on the organization), is `Err(ConcurrencyError)` and writes nothing.
   */
  save(connection: LinearConnection): Promise<Result<void, ConcurrencyError>>;
  /** Deletes the connection with its recorded events (its `disconnect`), conditional on its version: a stale delete is `Err(ConcurrencyError)` and writes nothing. */
  delete(connection: LinearConnection): Promise<Result<void, ConcurrencyError>>;
}
