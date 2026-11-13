import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { TicketDependency } from './ticket-dependency.js';

/**
 * The `ticket_dependencies` collection (ADR-0110 §3): one row per dependent ticket, in the organization of the context. Ticket ids are canonical text (the use
 * case canonicalizes what the caller typed).
 */
export interface TicketDependencyRepository {
  /**
   * Writes the dependency with its events (ADR-0021), conditional on its version: a new one is inserted, a loaded one updated. A stale version, or a second
   * dependency of the same dependent ticket (the unique index), answers `Err(ConcurrencyError)` and writes nothing. Joins an enclosing unit of work.
   */
  save(dependency: TicketDependency): Promise<Result<void, ConcurrencyError>>;
  /** The dependency the dependent ticket was opened for, if it was opened by an internal request. */
  findByDependentTicket(dependentTicketId: string): Promise<Option<TicketDependency>>;
  /** Every dependency of the origin ticket, open and resolved, in the order they were opened. */
  listByOriginTicket(originTicketId: string): Promise<readonly TicketDependency[]>;
}
