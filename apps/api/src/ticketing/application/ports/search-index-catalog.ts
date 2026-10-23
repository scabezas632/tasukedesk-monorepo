import { DomainError } from '../../../shared/kernel/domain-error.js';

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

/**
 * Application port: the Atlas Search indexes of the tickets where the tenant in context lives (ADR-0030 §2: a tenant may have a database of its own). Index
 * DDL only: it reads no document of any tenant.
 */
export interface SearchIndexCatalog {
  /** Whether the store can run Atlas Search at all (MongoDB Community cannot). Any other failure of the store is thrown. */
  available(): Promise<boolean>;
  /** Creates the index, or updates its definition when it differs. Never drops one. Thrown on a store without search: ask `available()` first. */
  ensure(index: SearchIndexDefinition): Promise<void>;
  /** Where the index `name` stands; `missing` on a store without search, never thrown for it. */
  status(name: string): Promise<SearchIndexStatus>;
}

/**
 * ADR-0082 §2: the organization chose Atlas Search on a MongoDB that has none (Community). The panel shows the option disabled with this reason, so this is a
 * request the panel would not make. The message is static.
 */
export class SearchEngineUnavailableError extends DomainError {
  readonly code = 'SEARCH_ENGINE_UNAVAILABLE';
  constructor() {
    super('This MongoDB server has no Atlas Search');
  }
}
