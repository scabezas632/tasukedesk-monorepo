import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { AgentNamesDirectory } from '../../ticketing/application/ports/agent.directory.js';
import type { AgentRepository } from '../domain/agent.repository.js';

/** The token the identity module provides `TicketListAgentNames` under, for the ticket list's order by assignee (ADR-0161 §5). */
export const TICKET_LIST_AGENT_NAMES = Symbol('TicketListAgentNames');

/** How many agents are read at once: the organization's agents are tens or hundreds, never a page worth of unbounded work. */
const CHUNK = 25;

/**
 * Implements the ticketing port `AgentNamesDirectory`: the display names of many agents, read in parallel chunks. An agent the organization does not have (or an
 * id that is not one) is simply absent. A deactivated agent keeps their name, so keeps their place in the order (ADR-0161 §5). Never the e-mail.
 */
export class TicketListAgentNames implements AgentNamesDirectory {
  constructor(private readonly agents: AgentRepository) {}

  async displayNamesOf(agentIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const wanted = [...new Set(agentIds.flatMap((id) => canonicalUuid(id) ?? []))];
    const names = new Map<string, string>();
    for (let from = 0; from < wanted.length; from += CHUNK) {
      const found = await Promise.all(wanted.slice(from, from + CHUNK).map(async (id) => [id, await this.agents.findById(id)] as const));
      for (const [id, agent] of found) if (agent.isSome()) names.set(id, agent.unwrap().toSnapshot().displayName);
    }
    return names;
  }
}
