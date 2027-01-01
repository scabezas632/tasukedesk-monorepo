import type { AgentNamesDirectory } from '../../ticketing/application/ports/agent.directory.js';
import type { TeamRepository } from '../../products/domain/team.repository.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { EscalationNames } from '../application/ports/escalation-names.js';

/** How many teams are read at once. */
const CHUNK = 25;

export interface TeamOfProduct {
  readonly name: string;
  readonly productId: string;
}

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
    return new Map([...(await this.teamsOf(teamIds))].map(([id, { name }]) => [id, name]));
  }

  /** The same teams with the product each one is of: over several products, two may be called the same (ADR-0192 §8). */
  async teamsOf(teamIds: readonly string[]): Promise<ReadonlyMap<string, TeamOfProduct>> {
    const wanted = [...new Set(teamIds.flatMap((id) => canonicalUuid(id) ?? []))];
    const known = new Map<string, TeamOfProduct>();
    for (let from = 0; from < wanted.length; from += CHUNK) {
      const chunk = wanted.slice(from, from + CHUNK);
      const found = await Promise.all(chunk.map((id) => this.teams.findById(id)));
      found.forEach((team, index) => {
        const id = chunk[index];
        if (id === undefined || team.isNone()) return;
        const { name, productId } = team.unwrap().toSnapshot();
        known.set(id, { name, productId });
      });
    }
    return known;
  }

  agentNames(agentIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return this.agents.displayNamesOf(agentIds);
  }
}
