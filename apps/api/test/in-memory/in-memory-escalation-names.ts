import type { EscalationNames } from '../../src/escalations/application/ports/escalation-names.js';

/** The names of teams and agents, set by the test; one that is not set has none (it sorts after the named ones). Records every batch it was asked for. */
export class InMemoryEscalationNames implements EscalationNames {
  private readonly teams = new Map<string, string>();
  private readonly agents = new Map<string, string>();
  readonly asked: Array<{ readonly kind: 'team' | 'agent'; readonly ids: readonly string[] }> = [];

  nameTeam(id: string, name: string): void {
    this.teams.set(id, name);
  }

  nameAgent(id: string, name: string): void {
    this.agents.set(id, name);
  }

  teamNames(teamIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    this.asked.push({ kind: 'team', ids: [...teamIds] });
    return Promise.resolve(new Map(teamIds.flatMap((id) => (this.teams.has(id) ? [[id, this.teams.get(id) as string] as const] : []))));
  }

  agentNames(agentIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    this.asked.push({ kind: 'agent', ids: [...agentIds] });
    return Promise.resolve(new Map(agentIds.flatMap((id) => (this.agents.has(id) ? [[id, this.agents.get(id) as string] as const] : []))));
  }
}
