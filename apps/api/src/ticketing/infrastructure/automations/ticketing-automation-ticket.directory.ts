import type { AutomationTicketDirectory, AutomationTicketSummary } from '../../../automations/application/ports/automation-ticket.directory.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { isWithheldFrom } from '../../../shared/kernel/frozen-data.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { TicketAccessPolicy } from '../../application/ticket-access.policy.js';
import type { TicketRepository } from '../../domain/ticket.repository.js';
import type { Ticket } from '../../domain/ticket.js';

/** ADR-0148 §2: ticketing names a ticket to the administration of the rules, only to whoever reads it (`TicketAccessPolicy.canRead`). */
export class TicketingAutomationTicketDirectory implements AutomationTicketDirectory {
  constructor(
    private readonly tickets: Pick<TicketRepository, 'findByIds' | 'findByNumber'>,
    private readonly access: TicketAccessPolicy,
  ) {}

  async readableOf(actor: ActorRef, ticketIds: readonly string[]): Promise<ReadonlyMap<string, AutomationTicketSummary>> {
    const found = new Map<string, AutomationTicketSummary>();
    if (ticketIds.length === 0) return found;
    for (const ticket of await this.tickets.findByIds(ticketIds)) {
      const summary = this.summaryFor(actor, ticket);
      if (summary !== undefined) found.set(summary.id, summary);
    }
    return found;
  }

  async readableByNumber(actor: ActorRef, number: string): Promise<Option<AutomationTicketSummary>> {
    const ticket = await this.tickets.findByNumber(number.trim().toUpperCase());
    const summary = ticket.isSome() ? this.summaryFor(actor, ticket.unwrap()) : undefined;
    return summary === undefined ? None : Some(summary);
  }

  private summaryFor(actor: ActorRef, ticket: Ticket): AutomationTicketSummary | undefined {
    if (ticket.productId === null || !this.access.canRead(actor, ticket)) return undefined;
    const snapshot = ticket.toSnapshot();
    const summary = { id: ticket.id, number: snapshot.number.toString(), productId: ticket.productId };
    return isWithheldFrom(actor, snapshot) ? { ...summary, subject: null, contentWithheld: true } : { ...summary, subject: snapshot.subject };
  }
}
