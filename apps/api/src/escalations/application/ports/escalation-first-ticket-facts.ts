import type { EscalationTicketPriority } from './escalation-ticket-digests.js';

/** What the escalations ask of the first ticket of an escalation, to sort by it (ADR-0161 §9): its priority and subject now, and the version they were read at. */
export interface EscalationFirstTicketFacts {
  readonly version: number;
  readonly priority: EscalationTicketPriority;
  /** Personal data; `null` when the ticket has none. */
  readonly subject: string | null;
}

/** Asked of ticketing, which implements it: the facts of one ticket now (`undefined` for an unknown one), read again at every refresh so an old event never writes an old value. */
export interface EscalationFirstTicketReader {
  factsOf(ticketId: string): Promise<EscalationFirstTicketFacts | undefined>;
}
