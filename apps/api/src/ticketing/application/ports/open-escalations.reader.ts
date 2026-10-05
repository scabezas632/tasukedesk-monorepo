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
}
