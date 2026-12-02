import type { AppLogger } from '../../shared/application/app-logger.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { Ticket } from '../domain/ticket.js';
import { clockCalendarOf } from '../domain/ticket-sla.js';
import type { ProductSlaTerms, SlaTermsDirectory } from './ports/sla-terms.directory.js';
import type { SlaNoticeTasks } from './sla-notice-tasks.js';

/**
 * Runs the customer's SLA clocks of a ticket (ADR-0058) inside the unit of work of the use case that changed it, so that a clock and the change that moved it
 * are one write and two changes of one ticket cannot race on them (the ticket's version decides). The use case calls it right before it saves the ticket.
 *
 * - `start`: the ticket entered a product (it was opened in it, or classified into it out of triage): it gets its clocks when the product's SLA is on and
 *   was already on when the ticket was created (ADR-0059 §1: `createdAt >= enabledAt`), with the policy of the company it has then (ADR-0060 §4).
 * - `recalculate`: the priority changed; the targets in force now for it (ADR-0059 §2), of the policy the ticket's company has now (ADR-0060).
 * - `retargetForCompany`: the company of the ticket changed (ADR-0041); the targets of the new company's policy for the current priority (ADR-0060 §5, §8.9).
 * - `keep`: anything the clocks follow may have changed (the status category, a discard or restore, a delivered reply, the pause of a marked reply): they
 *   are brought in line at `ctx.now`, each with the target it started with (ADR-0059 §2). The SLA of a product turned off later does not stop the clocks its tickets have:
 *   they are suspended (`followSlaSwitch`: no badge, notice, due key or breach, §8) until it is on again; the recompute walk does the same for the tickets nobody touches.
 *   The same goes for the first-response clock of a product that stops measuring it (`followFirstResponseSwitch`, ADR-0135 §3).
 *
 * Each of them then brings the at-risk and breach tasks of the ticket in line with its clocks (ADR-0058 §5, `SlaNoticeTasks`), in the same unit of work.
 */
export class TicketSlaKeeper {
  constructor(
    private readonly terms: SlaTermsDirectory,
    private readonly logger: AppLogger,
    private readonly notices: SlaNoticeTasks,
  ) {}

  async start(ticket: Ticket, ctx: DomainContext): Promise<void> {
    if (ticket.productId === null || ticket.slaClocks !== null) return;
    const found = await this.terms.termsOf(ticket.productId, ticket.companyId);
    if (found.isNone()) return;
    const terms = found.unwrap();
    // ADR-0059 §1: only a ticket CREATED while the product's SLA was on, whichever way it enters the product (a ticket of triage included).
    if (terms.enabled && terms.enabledAt !== null && ticket.toSnapshot().createdAt >= terms.enabledAt && ticket.startSlaClocks(terms, ctx)) {
      await this.notices.follow(ticket.id, null, ticket.slaClocks, clockCalendarOf(terms));
    }
  }

  /** ADR-0059 §2: the priority changed, so the clocks take the targets in force now for the new priority (and keep them from then on). */
  async recalculate(ticket: Ticket, ctx: DomainContext): Promise<void> {
    const terms = await this.termsFor(ticket);
    if (terms === undefined) return;
    const before = ticket.slaClocks;
    this.follow(ticket, terms);
    ticket.recalculateSlaTargets(terms, ctx);
    await this.notices.follow(ticket.id, before, ticket.slaClocks, clockCalendarOf(terms));
  }

  /**
   * ADR-0060 §5: the company of the ticket changed (ADR-0041, or an unlink): the clocks take the policy of the company it has now, for its current priority,
   * from their start; the stopped resolution of a SOLVED ticket too (§8.9). The notices move as for a priority change.
   */
  async retargetForCompany(ticket: Ticket, ctx: DomainContext): Promise<void> {
    const terms = await this.termsFor(ticket);
    if (terms === undefined) return;
    const before = ticket.slaClocks;
    this.follow(ticket, terms);
    ticket.retargetSlaForCompany(terms, ctx);
    await this.notices.follow(ticket.id, before, ticket.slaClocks, clockCalendarOf(terms));
  }

  async keep(ticket: Ticket, ctx: DomainContext): Promise<void> {
    const terms = await this.termsFor(ticket);
    if (terms === undefined) return;
    const before = ticket.slaClocks;
    this.follow(ticket, terms);
    ticket.keepSlaClocks(terms, ctx);
    await this.notices.follow(ticket.id, before, ticket.slaClocks, clockCalendarOf(terms));
  }

  /** The clocks follow both switches of the product: the whole SLA (ADR-0058 §8) and the first response (ADR-0135 §3). */
  private follow(ticket: Ticket, terms: ProductSlaTerms): void {
    ticket.followSlaSwitch(terms.enabled);
    ticket.followFirstResponseSwitch(terms.measureFirstResponse);
  }

  /**
   * The terms of a ticket that has clocks, with the policy of the company it has now (ADR-0060; `keep` reads only what every policy shares: the calendar, the
   * pause and the switch); `undefined` for one without.
   */
  private async termsFor(ticket: Ticket): Promise<ProductSlaTerms | undefined> {
    if (ticket.productId === null || ticket.slaClocks === null) return undefined;
    const terms = await this.terms.termsOf(ticket.productId, ticket.companyId);
    if (terms.isSome()) return terms.unwrap();
    // A product ticket's product exists, so this is a broken directory. The change of the ticket goes on: its clocks stay as they are until the next change.
    this.logger.warn('ticket_sla_terms_missing', { ticketId: ticket.id, productId: ticket.productId });
    return undefined;
  }
}
