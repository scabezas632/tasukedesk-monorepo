/**
 * What the escalations context asks of the products and identity contexts to sort by a name (ADR-0161 §9): the names of some teams and agents, read at the request
 * and only turned into a position, never stored, never in a cursor, a log or an answer. A name that cannot be read is simply absent from the answer: that team or
 * agent goes after the named ones. A deactivated agent keeps their name.
 */
export interface EscalationNames {
  teamNames(teamIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
  agentNames(agentIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
}
