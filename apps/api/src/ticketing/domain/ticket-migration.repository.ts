import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { TicketMigrationInProgressError } from './ticket-migration.errors.js';
import type { TicketMigration } from './ticket-migration.js';

/** The `ticket_migrations` collection (ADR-0142 §5): the passes of the organization of the context, kept as history once finished. */
export interface TicketMigrationRepository {
  /** Any spelling of a valid id finds the pass; a value that is not an id is `None`. */
  findById(id: string): Promise<Option<TicketMigration>>;
  /** The pass of the product that is running, if any (there is at most one). A product that is not an id has none. */
  findRunning(productId: string): Promise<Option<TicketMigration>>;
  /** The newest pass of the product, of any state: what the panel shows after one finished. A product that is not an id has none. */
  findLatest(productId: string): Promise<Option<TicketMigration>>;
  /**
   * Writes the pass with its events (ADR-0021), conditional on the version it was loaded with: a stale write is `Err(ConcurrencyError)`. A pass that would be a
   * second running one of its product is `Err(TicketMigrationInProgressError)` (a unique partial index, the race-free check). Neither writes anything.
   */
  save(migration: TicketMigration): Promise<Result<void, ConcurrencyError | TicketMigrationInProgressError>>;
}
