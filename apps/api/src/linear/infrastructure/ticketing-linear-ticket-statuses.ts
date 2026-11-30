import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import type { TicketRepository } from '../../ticketing/domain/ticket.repository.js';
import { TicketStateType } from '../../ticketing/domain/ticket-vocabulary.js';
import type { LinearTicketStatus, LinearTicketStatusReader } from '../application/ports/linear-ticket-statuses.js';

/**
 * `LinearTicketStatusReader` over the ticketing store, in the organization of the work in progress (ADR-0124 §6): the ticket's product and the status of
 * its workflow it is in now, `null` out of the workflow (triage, discarded). Ids only.
 */
export class TicketingLinearTicketStatuses implements LinearTicketStatusReader {
  constructor(private readonly tickets: Pick<TicketRepository, 'findById'>) {}

  async statusOf(ticketId: string): Promise<Option<LinearTicketStatus>> {
    const found = await this.tickets.findById(ticketId);
    if (found.isNone()) return None;
    const ticket = found.unwrap();
    const state = ticket.ticketState;
    return Some({ ticketId: ticket.id, productId: ticket.productId, statusId: state.type === TicketStateType.PRODUCT ? state.statusId : null });
  }
}
