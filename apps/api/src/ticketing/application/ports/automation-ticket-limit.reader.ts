/** ADR-0085 §4: whether automatic changes of a ticket reached the limit the panel flags. */
export interface AutomationTicketLimitReader {
  limitReached(ticketId: string): Promise<boolean>;
}
