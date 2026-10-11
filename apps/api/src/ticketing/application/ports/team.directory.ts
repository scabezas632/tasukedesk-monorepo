import type { Option } from '../../../shared/kernel/result.js';

/**
 * What the ticketing context asks of the products context about teams (ADR-0017, ADR-0025): the assignee of a ticket always
 * belongs to its owner team. The team is another aggregate, so the use case asks. The products context implements it.
 */
export interface TeamDirectory {
  /** The team exists and the agent is one of its members. */
  hasMember(teamId: string, agentId: string): Promise<boolean>;
  /** The name of a team (the signature's `{{team.name}}` and the `PRODUCT_ONLY` sender name, ADR-0048 §8); `None` for a team that does not exist. */
  nameOf(teamId: string): Promise<Option<string>>;
}
