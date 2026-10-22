import type { Option } from '../../../shared/kernel/result.js';

/**
 * What canned-responses asks of the identity context (ADR-0078 §4): the display name of the agent who inserts a reply, the `{{agent.displayName}}` field, as in the
 * signature (ADR-0048 §8). Never the e-mail. `None` for an agent the organization does not have. Identity's `TicketAgentDirectory` already answers it.
 */
export interface CannedResponseAgentDirectory {
  displayNameOf(agentId: string): Promise<Option<string>>;
}
