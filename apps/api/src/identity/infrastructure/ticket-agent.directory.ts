import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { AgentDirectory, AgentTimeZoneDirectory } from '../../ticketing/application/ports/agent.directory.js';
import type { AgentRepository } from '../domain/agent.repository.js';

/**
 * Implements the ticketing port `AgentDirectory`: the display name of an agent of the organization, the one fact of an agent a reply carries (never the e-mail), and
 * their `timeZone` preference (ADR-0102 §6), which the periods of a count are cut in (ADR-0128 §4).
 */
export class TicketAgentDirectory implements AgentDirectory, AgentTimeZoneDirectory {
  constructor(private readonly agents: AgentRepository) {}

  async displayNameOf(agentId: string): Promise<Option<string>> {
    const id = canonicalUuid(agentId);
    if (id === undefined) return None; // BSON UUIDs would throw on it
    return (await this.agents.findById(id)).map((agent) => agent.toSnapshot().displayName);
  }

  async timeZoneOf(agentId: string): Promise<Option<string>> {
    const id = canonicalUuid(agentId);
    if (id === undefined) return None;
    const found = await this.agents.findById(id);
    if (found.isNone()) return None;
    const { timeZone } = found.unwrap().toSnapshot().preferences;
    return timeZone === null ? None : Some(timeZone);
  }
}
