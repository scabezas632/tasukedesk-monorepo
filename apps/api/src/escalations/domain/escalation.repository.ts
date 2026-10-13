import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { Escalation } from './escalation.js';

export interface EscalationRepository {
  /** Any spelling of a valid id finds the escalation; a value that is not an id is `None`. */
  findById(id: string): Promise<Option<Escalation>>;
  /**
   * Every escalation linked to the ticket, open or closed, oldest first: a ticket has a handful. Inside a unit of work it reads what that work wrote, which is
   * how a use case knows whether the escalation it just closed was the last open one of the ticket (ADR-0055 §5).
   */
  findByTicket(ticketId: string): Promise<Escalation[]>;
  /** Aggregate + outbox rows, one transaction. `Err(ConcurrencyError)` on a stale write or a second creation of the same id. */
  save(escalation: Escalation): Promise<Result<void, ConcurrencyError>>;
}
