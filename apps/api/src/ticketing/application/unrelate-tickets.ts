import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { TicketNotFoundError, TicketNotRelatableError } from '../domain/ticketing.errors.js';
import { loadRelatableTicket } from './relate-tickets.js';
import type { TicketPairAccessError, TicketPairCommand, TicketRelationDeps } from './relate-tickets.js';

export interface TicketsUnrelated {
  readonly ticketId: string;
  readonly relatedTicketId: string;
  /** `false` when the two were not related and nothing changed (idempotent). */
  readonly unrelated: boolean;
}

/**
 * "Desrelacionar" (ADR-0076 §1): the same people as relating (the owner help desk, asked of both tickets), whatever state the tickets are in now: a relation is
 * kept when a ticket closes or is discarded, and can be undone then. A pair that is not related answers success with no event. It never touches escalations: a
 * ticket linked to one through its relations stays linked (ADR-0066 §5).
 *
 * The other ticket may no longer be loadable (deleted after its retention): then the relation is still undone, asking the access rules of the ticket in the path
 * only, and the event carries the stored pair. With no relation either, that ticket is not found (404), as one the actor does not see.
 */
export class UnrelateTickets {
  constructor(private readonly deps: TicketRelationDeps) {}

  async execute(command: TicketPairCommand): Promise<Result<TicketsUnrelated, TicketPairAccessError>> {
    const first = await loadRelatableTicket(this.deps, command.actor, command.ticketId);
    if (first.isErr()) return first;
    const ticket = first.unwrap();
    const otherId = canonicalUuid(command.relatedTicketId);
    if (otherId === undefined) return Err(new TicketNotFoundError());
    if (otherId === ticket.id) return Err(new TicketNotRelatableError('SAME_TICKET'));
    const found = await this.deps.relations.find(ticket.id, otherId);
    const other = await this.deps.tickets.findById(otherId);
    if (other.isSome() || found.isNone()) {
      const second = await loadRelatableTicket(this.deps, command.actor, otherId); // the rules of both tickets when both are there
      if (second.isErr()) return second;
    }
    const answer = (unrelated: boolean): TicketsUnrelated => ({ ticketId: ticket.id, relatedTicketId: otherId, unrelated });
    if (found.isNone()) return Ok(answer(false));
    const relation = found.unwrap();
    relation.unrelate(ticket.id, this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId }));
    return Ok(answer(await this.deps.relations.remove(relation))); // false: a concurrent unrelate won, and recorded it
  }
}
