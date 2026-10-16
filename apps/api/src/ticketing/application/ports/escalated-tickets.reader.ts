/**
 * B8: what the history of a customer or a company (ADR-0057 §4) asks the escalations context for the read-only access of a specialist (ADR-0055 §6), once per
 * page: the tickets an escalation took to the agent's teams. Asked by team, never with a list of the customer's tickets, so the cost of a page never follows
 * how many tickets the customer has. The escalations context implements it, next to `EscalatedTeamsReader`.
 */
export interface EscalatedTicketsReader {
  /**
   * Every ticket of `productIds` with an escalation (open or closed) that passed through one of `teamIds` on any leg, each once, in no particular order. None
   * for no team or no product; what is not an id names nothing.
   */
  ticketIdsEscalatedTo(teamIds: readonly string[], productIds: readonly string[]): Promise<readonly string[]>;
}
