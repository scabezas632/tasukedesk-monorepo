/**
 * What the ticketing context asks of the escalations context for the validator `NO_OPEN_ESCALATIONS` (golden rule 6): does the
 * ticket have an escalation that is still open (`PENDING`, `IN_PROGRESS` or `AWAITING_INFORMATION`)? Escalations arrive in Phase 3
 * (`docs/08`), so until then the adapter answers that none is: `NoOpenEscalations`. When they exist the escalations context
 * implements this port, and the rule is already enforced where it belongs.
 *
 * It is asked inside the transaction of the move. An escalation that opens at the same moment moves the ticket to its internal
 * review status, which is a change of the same ticket, so one of the two loses on the version of the ticket.
 */
export interface OpenEscalationsReader {
  hasOpenEscalations(ticketId: string): Promise<boolean>;
  /**
   * The ticket's escalation window (ADR-0053 §4): the id of the escalation that took it from no open escalation to at least one, while any is still open;
   * `null` when none is open. The escalation notice of a window leaves only while this still answers that window's key.
   */
  openWindowOf(ticketId: string): Promise<string | null>;
  /** ADR-0125 §3: whether an escalation of the ticket waits for its help desk (`AWAITING_INFORMATION`, ADR-0055 §4): then it is the help desk's turn. */
  hasEscalationAwaitingInformation(ticketId: string): Promise<boolean>;
}
