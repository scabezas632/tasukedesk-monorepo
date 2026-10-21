import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { TicketRelation } from './ticket-relation.js';

/**
 * The `ticket_relations` collection (ADR-0076 §1): one row per related pair, in the organization of the context. Ticket ids are canonical text (the use
 * case canonicalizes what the caller typed).
 */
export interface TicketRelationRepository {
  /**
   * Writes a new relation with its events (ADR-0021). A pair related already (the unique index on the pair, a concurrent relate that won) answers
   * `Err(ConcurrencyError)` and writes nothing: the caller reads `exists` again.
   */
  add(relation: TicketRelation): Promise<Result<void, ConcurrencyError>>;
  /** The relation of the two tickets, asked in either order. */
  find(ticketId: string, otherTicketId: string): Promise<Option<TicketRelation>>;
  exists(ticketId: string, otherTicketId: string): Promise<boolean>;
  /** Every relation of the ticket (at most 200), newest first. */
  relatedOf(ticketId: string): Promise<readonly TicketRelation[]>;
  countOf(ticketId: string): Promise<number>;
  /**
   * Removes the relation with the events it recorded (its `unrelate`), in one unit of work (joining an enclosing one). False when it was gone already (a
   * concurrent unrelate won): nothing is written then.
   */
  remove(relation: TicketRelation): Promise<boolean>;
  /** `remove` for several relations in ONE unit of work (joining an enclosing one): the relations that were still there. */
  removeAllOf(relations: readonly TicketRelation[]): Promise<number>;
}
