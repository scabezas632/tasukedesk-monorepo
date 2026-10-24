/** An Atlas Search index as it is declared (ADR-0082 §2): its name and its definition, which the store keeps as given. */
export interface SearchIndexDefinition {
  readonly name: string;
  readonly definition: Readonly<Record<string, unknown>>;
}

/**
 * Where an Atlas Search index stands (ADR-0082 §2): `missing` (it does not exist, or the store has no search), `building` (created or being updated, not
 * queryable yet), `ready` (queryable) or `failed` (Atlas could not build it).
 */
export const SEARCH_INDEX_STATUSES = ['missing', 'building', 'ready', 'failed'] as const;
export type SearchIndexStatus = (typeof SEARCH_INDEX_STATUSES)[number];

/** From the worst to the best: an index that failed needs the administrator, one that is missing needs Atlas chosen again, one that builds only needs time. */
const WORST_FIRST: readonly SearchIndexStatus[] = ['failed', 'missing', 'building', 'ready'];

/** ADR-0082 §6 phase B: where a search over several indexes stands, which is where the worst of them stands (`ready` only when every one is). */
export function worstSearchIndexStatus(statuses: readonly SearchIndexStatus[]): SearchIndexStatus {
  return WORST_FIRST.find((status) => statuses.includes(status)) ?? 'ready';
}

/**
 * Application port: the Atlas Search indexes of the tickets and the messages where the tenant in context lives (ADR-0030 §2: a tenant may have a database of its
 * own), each named by its index. Index DDL only: it reads no document of any tenant.
 */
export interface SearchIndexCatalog {
  /** Whether the store can run Atlas Search at all, on every collection the catalog indexes (MongoDB Community cannot). Any other failure of the store is thrown. */
  available(): Promise<boolean>;
  /** Creates the index, or updates its definition when it differs or when its last build FAILED. Never drops one. Thrown on a store without search: ask `available()` first. */
  ensure(index: SearchIndexDefinition): Promise<void>;
  /** Where the index `name` stands; `missing` on a store without search, never thrown for it. */
  status(name: string): Promise<SearchIndexStatus>;
}
