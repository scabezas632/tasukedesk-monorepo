import type { SlaStatusHistory } from '../../domain/ticket-sla.js';

/** The most steps of one ticket read; a ticket with more has no history to trust (ADR-0168). */
export const MAX_STATUS_STEPS = 1000;

/**
 * Where a ticket has been, from its history (`ticket_activity`, ADR-0067), in the tenant of the context: what the refund of the on-hold time reads (ADR-0168).
 * One bounded read per ticket.
 */
export interface TicketStatusHistoryReader {
  /** The steps of the ticket, oldest first (by instant, then by event id); `null` when there are more than `MAX_STATUS_STEPS`. A value that is not an id has none. */
  stepsOf(ticketId: string): Promise<SlaStatusHistory>;
}
