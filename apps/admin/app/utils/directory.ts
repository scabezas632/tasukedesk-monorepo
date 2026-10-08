import type { Company, ProductAgent, Status, Team, Topic } from '@tasuke/sdk';

/** What `GET /api/products/{id}/directory` returns: the names behind the ids of one product's tickets (ADR-0038). */
export interface Directory {
  readonly defaultNewStatusId: string;
  readonly statuses: readonly Status[];
  readonly topics: readonly Topic[];
  readonly teams: readonly Team[];
  readonly agents: readonly ProductAgent[];
  readonly companies: readonly Company[];
}

type MaybeId = string | null | undefined;

/**
 * Turns ids into names everywhere in the panel. An id it does not know is `undefined`: the screen shows a dash, never the raw id, and never the name of another record.
 * Archived statuses and topics stay readable (tickets keep the status they have); a deactivated agent still has a name.
 */
export function createLookup(directory: Directory) {
  const find = <T extends { readonly id: string }>(items: readonly T[], id: MaybeId): T | undefined => (id == null ? undefined : items.find((item) => item.id === id));
  const byName = <T extends { readonly name: string }>(items: readonly T[]): T[] => [...items].sort((a, b) => a.name.localeCompare(b.name));
  return {
    status: (id: MaybeId) => find(directory.statuses, id),
    statusName: (id: MaybeId) => find(directory.statuses, id)?.name,
    topicName: (id: MaybeId) => find(directory.topics, id)?.name,
    teamName: (id: MaybeId) => find(directory.teams, id)?.name,
    agent: (id: MaybeId) => find(directory.agents, id),
    agentName: (id: MaybeId) => find(directory.agents, id)?.displayName,
    companyName: (id: MaybeId) => find(directory.companies, id)?.name,
    /** The agents who can be given a ticket of this team: its members, as long as they are active. The API decides the rest (a supervisor to reassign, for instance). */
    assignableAgents: (teamId: MaybeId): ProductAgent[] => {
      const team = find(directory.teams, teamId);
      return team === undefined ? [] : directory.agents.filter((agent) => agent.active && team.memberIds.includes(agent.id));
    },
    activeTopics: (): Topic[] => byName(directory.topics.filter((topic) => !topic.archived)),
    teams: (): Team[] => byName(directory.teams),
  };
}

export type Lookup = ReturnType<typeof createLookup>;
