import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';

/** The ticket a reader may see the time in status of: its canonical id and the product it is in now (null while in triage). */
export interface ReadableTicket {
  readonly ticketId: string;
  readonly productId: string | null;
}

/** The two fields of a ticket the origin section shows (ADR-0114 decision 9): its number and its product. Nothing else of the ticket crosses this port. */
export interface TicketSummary {
  readonly number: string;
  readonly productId: string;
}

/**
 * What the ticket view asks of `ticketing` (ADR-0114): who may read a ticket, with the ADR-0063 rule, and the summary of the origin of a moved ticket. The
 * adapter reads tickets through the ticketing store and applies `TicketAccessPolicy`, so the view and `GetTicket` can never disagree on who reads a ticket.
 */
export interface TicketTimeInStatusAccess {
  /** `None` for a ticket that does not exist, an id that is not one, and a ticket the actor may not read: the view answers all of them "not found" (ADR-0063). */
  readable(actor: ActorRef, ticketId: string): Promise<Option<ReadableTicket>>;
  /** The number and product of a ticket, with NO access check: the origin of a destination the actor reads (decision 9). `None` when it is gone or has no product. */
  summaryOf(ticketId: string): Promise<Option<TicketSummary>>;
}
