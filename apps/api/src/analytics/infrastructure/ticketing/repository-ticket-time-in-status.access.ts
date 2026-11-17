import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { TicketAccessPolicy } from '../../../ticketing/application/ticket-access.policy.js';
import type { TicketRepository } from '../../../ticketing/domain/ticket.repository.js';
import type { ReadableTicket, TicketSummary, TicketTimeInStatusAccess } from '../../application/ports/ticket-time-in-status.access.js';

/**
 * ADR-0114: who may read the time in status of a ticket, answered by the ticketing store and the same `TicketAccessPolicy.canRead` that `GetTicket` applies
 * (ADR-0063), so the two cannot disagree. A ticket in triage has no product and the policy reads it for nobody here, exactly as `GetTicket` answers it.
 */
export class RepositoryTicketTimeInStatusAccess implements TicketTimeInStatusAccess {
  constructor(
    private readonly tickets: Pick<TicketRepository, 'findById'>,
    private readonly policy: Pick<TicketAccessPolicy, 'canRead'>,
  ) {}

  async readable(actor: ActorRef, ticketId: string): Promise<Option<ReadableTicket>> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return None;
    const found = await this.tickets.findById(id);
    if (found.isNone() || !this.policy.canRead(actor, found.unwrap())) return None;
    const ticket = found.unwrap();
    return Some({ ticketId: ticket.id, productId: ticket.productId });
  }

  async summaryOf(ticketId: string): Promise<Option<TicketSummary>> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return None;
    const found = await this.tickets.findById(id);
    if (found.isNone()) return None;
    const { number, productId } = found.unwrap();
    return productId === null ? None : Some({ number, productId });
  }
}
