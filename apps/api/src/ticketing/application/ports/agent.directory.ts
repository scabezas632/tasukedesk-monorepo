import type { Option } from '../../../shared/kernel/result.js';

/**
 * Asked of the identity context: the display name of an agent, the one personal fact of an agent a reply may carry (the signature's `{{agent.displayName}}`
 * and the `AGENT_AND_PRODUCT` sender name, ADR-0048 §8). Never the e-mail. `None` for an agent the organization does not have.
 */
export interface AgentDirectory {
  displayNameOf(agentId: string): Promise<Option<string>>;
}
