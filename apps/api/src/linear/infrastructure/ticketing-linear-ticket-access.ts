import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { GetTicket } from '../../ticketing/application/get-ticket.js';
import { TicketNotFoundError } from '../../ticketing/domain/ticketing.errors.js';
import type { LinearTicketAccess, LinearTicketAccessLevel, LinearTicketReading } from '../application/ports/linear-ticket-access.js';

/**
 * `LinearTicketAccess` over the ticketing context's own read of a ticket (`GetTicket`), so who may see a ticket's issue and ask for one is exactly who may
 * read and work the ticket, decided there (golden rule 9). An agent's view that is read-only (a VIEWER of the product, ADR-0121 §5) only reads it; any
 * other agent's view works it; a customer, or a refused or unknown ticket (`TicketNotFoundError`, the one answer of both), has no access. Any other failure
 * of the read is no refusal: it propagates (a 5xx), never a 404 that hides an outage.
 */
export class TicketingLinearTicketAccess implements LinearTicketAccess {
  constructor(private readonly tickets: Pick<GetTicket, 'execute'>) {}

  async accessOf(actor: ActorRef, ticketId: string): Promise<LinearTicketAccessLevel> {
    return (await this.readingOf(actor, ticketId)).level;
  }

  /** The origin of a moved ticket comes from the same read: its id only when the agent may read it (`GetTicket` names it by number alone otherwise). */
  async readingOf(actor: ActorRef, ticketId: string): Promise<LinearTicketReading> {
    const none: LinearTicketReading = { level: 'NONE', productId: null, movedFromTicketId: null };
    if (actor.type !== 'AGENT') return none;
    const read = await this.tickets.execute({ actor, ticketId });
    if (read.isErr()) {
      const error: unknown = read.unwrapErr();
      if (error instanceof TicketNotFoundError) return none;
      throw error;
    }
    const view = read.unwrap();
    if (view.viewer !== 'AGENT') return none;
    const origin = view.origin;
    const reading = { productId: view.productId ?? null, movedFromTicketId: origin?.kind === 'MOVE' ? origin.ticketId : null };
    if (view.frozenAt !== undefined) return { level: 'READS', ...reading, frozen: true }; // ADR-0191 §5: nobody works it, not even the privacy officer
    return { level: view.readOnlyAccess === true ? 'READS' : 'WORKS', ...reading };
  }
}
