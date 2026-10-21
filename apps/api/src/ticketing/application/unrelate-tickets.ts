import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { loadTicketPair } from './relate-tickets.js';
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
 */
export class UnrelateTickets {
  constructor(private readonly deps: TicketRelationDeps) {}

  async execute(command: TicketPairCommand): Promise<Result<TicketsUnrelated, TicketPairAccessError>> {
    const loaded = await loadTicketPair(this.deps, command);
    if (loaded.isErr()) return loaded;
    const [ticket, other] = loaded.unwrap();
    const answer = (unrelated: boolean): TicketsUnrelated => ({ ticketId: ticket.id, relatedTicketId: other.id, unrelated });
    const found = await this.deps.relations.find(ticket.id, other.id);
    if (found.isNone()) return Ok(answer(false));
    const relation = found.unwrap();
    relation.unrelate(ticket.id, this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId }));
    return Ok(answer(await this.deps.relations.remove(relation))); // false: a concurrent unrelate won, and recorded it
  }
}
