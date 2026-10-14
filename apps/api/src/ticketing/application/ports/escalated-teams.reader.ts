/**
 * What ticketing asks of the escalations context for the read-only access of a specialist (ADR-0055 §6, precising ADR-0017): the members of the team an
 * escalation of a ticket is at read that ticket and its conversation, without the customer's address, and never reply (golden rule 1). The escalation may be
 * open or closed, and every team it passed through keeps the access as history (a team that redirected it away included). The escalations context implements it.
 */
export interface EscalatedTeamsReader {
  /** Every team the escalations of the ticket passed through (all legs), each once; none for a ticket without escalations or a value that is not an id. */
  teamsOf(ticketId: string): Promise<readonly string[]>;
  /** Of `ticketIds`, the ones with an escalation that passed through one of `teamIds`. */
  ticketsEscalatedTo(teamIds: readonly string[], ticketIds: readonly string[]): Promise<ReadonlySet<string>>;
}
