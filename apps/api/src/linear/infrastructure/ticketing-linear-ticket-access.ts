import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { GetTicket } from '../../ticketing/application/get-ticket.js';
import type { LinearTicketAccess, LinearTicketAccessLevel } from '../application/ports/linear-ticket-access.js';

/**
 * `LinearTicketAccess` over the ticketing context's own read of a ticket (`GetTicket`), so who may see a ticket's issue and ask for one is exactly who may
 * read and work the ticket, decided there (golden rule 9). An agent's view that is read-only (a VIEWER of the product, ADR-0121 §5) only reads it; any
 * other agent's view works it; a customer, or a refused or unknown ticket, has no access.
 */
export class TicketingLinearTicketAccess implements LinearTicketAccess {
  constructor(private readonly tickets: Pick<GetTicket, 'execute'>) {}

  async accessOf(actor: ActorRef, ticketId: string): Promise<LinearTicketAccessLevel> {
    if (actor.type !== 'AGENT') return 'NONE';
    const read = await this.tickets.execute({ actor, ticketId });
    if (read.isErr()) return 'NONE';
    const view = read.unwrap();
    if (view.viewer !== 'AGENT') return 'NONE';
    return view.readOnlyAccess === true ? 'READS' : 'WORKS';
  }
}
