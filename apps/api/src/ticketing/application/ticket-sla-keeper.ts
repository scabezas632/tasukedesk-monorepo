import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { Ticket } from '../domain/ticket.js';
import type { SlaTermsDirectory } from './ports/sla-terms.directory.js';

/**
 * Runs the customer's SLA clocks of a ticket (ADR-0058) inside the unit of work of the use case that changed it, so that a clock and the change that moved it
 * are one write and two changes of one ticket cannot race on them (the ticket's version decides). The use case calls it right before it saves the ticket.
 *
 * - `start`: the ticket entered a product (it was opened in it, or classified into it out of triage): it gets its clocks when the product's SLA is on (§8).
 *   Only then: a ticket that was already in the product when its SLA was turned on never gets one, so no rule about when the SLA was enabled is needed.
 * - `keep`: anything the clocks follow may have changed (the status category, the priority, a delivered reply, the pause of a marked reply): they are brought
 *   in line at `ctx.now` with the targets and calendar in force (§8). The SLA of a product turned off later does not stop the clocks its tickets have:
 *   whether they are shown is the reader's to decide (§8: no badge for a product with the SLA off).
 */
export class TicketSlaKeeper {
  constructor(private readonly terms: SlaTermsDirectory) {}

  async start(ticket: Ticket, ctx: DomainContext): Promise<void> {
    if (ticket.productId === null || ticket.slaClocks !== null) return;
    const terms = await this.terms.termsOf(ticket.productId);
    if (terms.isSome() && terms.unwrap().enabled) ticket.startSlaClocks(terms.unwrap(), ctx);
  }

  async keep(ticket: Ticket, ctx: DomainContext): Promise<void> {
    if (ticket.productId === null || ticket.slaClocks === null) return;
    const terms = await this.terms.termsOf(ticket.productId);
    // A product ticket's product exists: none here is a broken directory, a fault and never an outcome.
    if (terms.isNone()) throw new Error(`The product ${ticket.productId} of the ticket ${ticket.id} has no SLA`);
    ticket.keepSlaClocks(terms.unwrap(), ctx);
  }
}
