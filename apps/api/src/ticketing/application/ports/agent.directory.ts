import type { Option } from '../../../shared/kernel/result.js';

/**
 * Asked of the identity context: the display name of an agent, the one personal fact of an agent a reply may carry (the signature's `{{agent.displayName}}`
 * and the `AGENT_AND_PRODUCT` sender name, ADR-0048 §8), Never the e-mail. `None` for an agent the organization does not have.
 */
export interface AgentDirectory {
  displayNameOf(agentId: string): Promise<Option<string>>;
}

/**
 * ADR-0128 §4: asked of the identity context: the time zone an agent chose (their `timeZone` preference, an IANA name), which the periods of a count are cut in. A
 * port of its own so that the readers of display names stay as narrow as they were; the identity adapter implements both.
 */
export interface AgentTimeZoneDirectory {
  /** `None` for an agent without a time zone, one that the organization does not have, and a value that is not an id. */
  timeZoneOf(agentId: string): Promise<Option<string>>;
}
