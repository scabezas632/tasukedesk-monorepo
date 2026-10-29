/** What the public survey page reads of a ticket: its human-readable number (ADR-0018), without importing the ticketing domain. */
export interface TicketNumberReader {
  /** `undefined` when the ticket no longer exists. */
  numberOf(ticketId: string): Promise<string | undefined>;
}
