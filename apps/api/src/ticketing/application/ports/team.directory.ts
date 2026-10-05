/**
 * What the ticketing context asks of the products context about teams (ADR-0017, ADR-0025): the assignee of a ticket always
 * belongs to its owner team. The team is another aggregate, so the use case asks. The products context implements it.
 */
export interface TeamDirectory {
  /** The team exists and the agent is one of its members. */
  hasMember(teamId: string, agentId: string): Promise<boolean>;
}
