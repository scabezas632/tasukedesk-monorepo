import type { Company, ProductAgent, Status, Team, Topic } from '@tasuke/sdk';
import { sortedCompanies } from './companies';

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

/** What a cell shows for an id nobody can name. */
export const UNKNOWN = '—';

/**
 * The text of a cell that holds an id. No id is a state of its own and has its own words (`whenAbsent`: "unassigned", "no topic"); an id the directory does not know is a different thing,
 * a dash, never the id and never the words of the first case. Every cell of the panel that turns an id into a name goes through here.
 */
export const cellText = (id: MaybeId, name: string | undefined, whenAbsent: string = UNKNOWN): string => (id == null ? whenAbsent : (name ?? UNKNOWN));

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
    /** Every company of the registry by name (case and accents ignored), for choosing one. */
    companies: (): Company[] => sortedCompanies(directory.companies),
    activeTopics: (): Topic[] => byName(directory.topics.filter((topic) => !topic.archived)),
    teams: (): Team[] => byName(directory.teams),
  };
}

export type Lookup = ReturnType<typeof createLookup>;
