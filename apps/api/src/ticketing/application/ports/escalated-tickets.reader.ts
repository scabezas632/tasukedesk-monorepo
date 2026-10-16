/** R3 review: whose history it is: a customer, a company, or both (the filters of the list); each given one must match. */
export interface EscalatedTicketsCustomer {
  readonly contactId?: string | undefined;
  readonly companyId?: string | undefined;
}

/**
 * B8: what the history of a customer or a company (ADR-0057 §4) asks the escalations context for the read-only access of a specialist (ADR-0055 §6), once per
 * page: the tickets an escalation took to the agent's teams FOR THAT CUSTOMER (R3 review: the escalation keeps the contact and the company of its ticket). Asked
 * by team and customer through an index, never with a list of the customer's tickets, so a page reads only that customer's escalations, whatever their number
 * of tickets or the escalations of other customers. The escalations context implements it, next to `EscalatedTeamsReader`.
 */
export interface EscalatedTicketsReader {
  /**
   * Every ticket of `productIds` of `customer` with an escalation (open or closed) that passed through one of `teamIds` on any leg, each once, in no particular
   * order. None for no team, no product or no customer; what is not an id names nothing. An escalation stored before it kept its customer matches no history.
   */
  ticketIdsEscalatedTo(teamIds: readonly string[], productIds: readonly string[], customer: EscalatedTicketsCustomer): Promise<readonly string[]>;
}
