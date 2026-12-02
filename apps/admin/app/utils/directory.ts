import type { Company, ProductAgent, Status, Tag, Team, Topic } from '@tasuke/sdk';
import { sortedCompanies } from './companies';
import { topicPath, topicRows } from './topic-tree';

/** What `GET /api/products/{id}/directory` returns: the names behind the ids of one product's tickets (ADR-0038), its tags included (ADR-0091). */
export interface Directory {
  readonly defaultNewStatusId: string;
  readonly statuses: readonly Status[];
  readonly topics: readonly Topic[];
  readonly teams: readonly Team[];
  readonly agents: readonly ProductAgent[];
  readonly companies: readonly Company[];
  /** ADR-0091 §1: the tag catalog of the product, archived tags included. Absent in a directory built without it (a test fixture): read as none. */
  readonly tags?: readonly Tag[];
}

/** A directory with nothing in it: every id reads as unknown. */
export const EMPTY_DIRECTORY: Directory = { defaultNewStatusId: '', statuses: [], topics: [], teams: [], agents: [], companies: [] };

type MaybeId = string | null | undefined;

/**
 * ADR-0134 §3: the people of a picker or a filter, the logged-in agent first and the others by display name (the collation every list of agents uses). A new array: the input stays as it is.
 * Without `meId`, or when that agent is not in the list, it is the plain alphabetical order.
 */
export function agentsMeFirst<T extends { readonly id: string; readonly displayName: string }>(agents: readonly T[], meId?: string): T[] {
  return [...agents].sort((a, b) => Number(b.id === meId) - Number(a.id === meId) || a.displayName.localeCompare(b.displayName));
}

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
    /** Every status of the product, archived ones included. */
    statuses: (): readonly Status[] => directory.statuses,
    statusName: (id: MaybeId) => find(directory.statuses, id)?.name,
    topicName: (id: MaybeId) => find(directory.topics, id)?.name,
    /** The names from the root to the topic (ADR-0042: a ticket shows the whole path, «Aplicación Mobile › Problema de Login»); `undefined` for no topic or one nobody can name. */
    topicPath: (id: MaybeId): string[] | undefined => (id == null ? undefined : topicPath(directory.topics, id)),
    /** The active topics in the order of their tree, each with its path and whether it has active subtopics: the choices of a filter. */
    topicChoices: (): { id: string; path: string[]; hasChildren: boolean }[] =>
      topicRows(directory.topics)
        .filter((row) => !row.topic.archived)
        .map((row) => ({ id: row.topic.id, path: [...row.path], hasChildren: row.activeChildren > 0 })),
    teamName: (id: MaybeId) => find(directory.teams, id)?.name,
    agent: (id: MaybeId) => find(directory.agents, id),
    agentName: (id: MaybeId) => find(directory.agents, id)?.displayName,
    companyName: (id: MaybeId) => find(directory.companies, id)?.name,
    /** The active agents of the product by name (ADR-0063 §3: any of them can be given a ticket of the product, whatever their team). The API decides the rest. */
    activeAgents: (): ProductAgent[] => directory.agents.filter((agent) => agent.active).sort((a, b) => a.displayName.localeCompare(b.displayName)),
    /**
     * Who can be given work in the product, by name (ADR-0121 §4): the active agents the API does not mark `assignable: false`, so never a VIEWER (listed, because the history names them,
     * never assignable). An agent with no mark (a directory read before the API sent it, a test fixture) is assignable, as every active agent was. The pickers of an assignee, of the
     * agents a rule names and of the members of a team offer these; the API decides.
     */
    assignableAgents: (): ProductAgent[] => directory.agents.filter((agent) => agent.active && agent.assignable !== false).sort((a, b) => a.displayName.localeCompare(b.displayName)),
    /** Every company of the registry by name (case and accents ignored), for choosing one. */
    companies: (): Company[] => sortedCompanies(directory.companies),
    activeTopics: (): Topic[] => byName(directory.topics.filter((topic) => !topic.archived)),
    /** Every topic of the product, archived ones included: what the topic of a ticket is chosen and named from. */
    topics: (): readonly Topic[] => directory.topics,
    teams: (): Team[] => byName(directory.teams),
    /** ADR-0091 §1: a tag of the catalog, archived ones included (tickets and companies keep them, marked). */
    tag: (id: MaybeId): Tag | undefined => find(directory.tags ?? [], id),
    /** Every tag of the catalog, archived ones included, by name: the choices of a filter. */
    tags: (): Tag[] => byName(directory.tags ?? []),
    /** The active tags by name: what can be added to a ticket, a company or a rule. */
    activeTags: (): Tag[] => byName((directory.tags ?? []).filter((tag) => !tag.archived)),
  };
}

export type Lookup = ReturnType<typeof createLookup>;
