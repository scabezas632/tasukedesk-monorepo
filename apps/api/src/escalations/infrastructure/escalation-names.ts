import type { AgentNamesDirectory } from '../../ticketing/application/ports/agent.directory.js';
import type { TeamRepository } from '../../products/domain/team.repository.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { EscalationNames } from '../application/ports/escalation-names.js';

/** How many teams are read at once. */
const CHUNK = 25;

/**
 * Implements `EscalationNames` (ADR-0161 §9) over the teams of products and the agent names the ticket list already reads (`AgentNamesDirectory`, which keeps a
 * deactivated agent's name and never reads an e-mail). A team or agent that does not exist, or an id that is not one, is simply absent. The names are only turned
 * into a position by the use case: they are never stored, put in a cursor, logged or answered.
 */
export class DirectoryEscalationNames implements EscalationNames {
  constructor(
    private readonly teams: TeamRepository,
    private readonly agents: AgentNamesDirectory,
  ) {}

  async teamNames(teamIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const wanted = [...new Set(teamIds.flatMap((id) => canonicalUuid(id) ?? []))];
    const names = new Map<string, string>();
    for (let from = 0; from < wanted.length; from += CHUNK) {
      const chunk = wanted.slice(from, from + CHUNK);
      const found = await Promise.all(chunk.map((id) => this.teams.findById(id)));
      found.forEach((team, index) => {
        const id = chunk[index];
        if (id !== undefined && team.isSome()) names.set(id, team.unwrap().toSnapshot().name);
      });
    }
    return names;
  }

  agentNames(agentIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return this.agents.displayNamesOf(agentIds);
  }
}
