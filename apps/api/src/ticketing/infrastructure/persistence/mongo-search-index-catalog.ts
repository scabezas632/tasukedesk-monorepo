import { isDeepStrictEqual } from 'node:util';
import { SearchUnavailableError, isSearchUnavailable } from '../../../shared/infrastructure/persistence/search-unavailable.js';
import { readyFor } from '../../../shared/infrastructure/persistence/tenant-models.js';
import { MESSAGES_SEARCH_INDEX } from './message-search-index.js';
import { TICKETS_SEARCH_INDEX } from './ticket-search-index.js';
import type { SearchIndexCatalog, SearchIndexDefinition, SearchIndexStatus } from '../../application/ports/search-index-catalog.js';

/** A search index as `$listSearchIndexes` describes it: the fields read here. */
interface ListedSearchIndex {
  readonly name?: unknown;
  readonly status?: unknown;
  readonly queryable?: unknown;
  readonly latestDefinition?: unknown;
}

/** The driver's search index commands on a collection (MongoDB 6.0.7+ / Atlas). */
interface SearchIndexCommands {
  listSearchIndexes(name?: string): { toArray(): Promise<ListedSearchIndex[]> };
  createSearchIndex(description: { name: string; type: 'search'; definition: Record<string, unknown> }): Promise<string>;
  updateSearchIndex(name: string, definition: Record<string, unknown>): Promise<void>;
}

/** Atlas statuses (`status`) of an index that is not there or is going away. */
const GONE: ReadonlySet<unknown> = new Set(['DOES_NOT_EXIST', 'DELETING']);

function statusOf(index: ListedSearchIndex | undefined): SearchIndexStatus {
  if (index === undefined || GONE.has(index.status)) return 'missing';
  if (index.status === 'FAILED') return 'failed';
  // READY, or BUILDING/STALE while a previous definition still answers: a search can use it.
  return index.status === 'READY' || index.queryable === true ? 'ready' : 'building';
}

/**
 * Whether the index already has `declared`: each top-level key declared (`mappings`) equal in the stored definition, whatever the order of keys. Keys Atlas
 * adds itself (default analyzers) do not count, so ensuring an unchanged definition never rebuilds the index; anything declared that differs updates it, and
 * Atlas builds the new version while the previous one keeps answering.
 */
function sameDefinition(stored: unknown, declared: Record<string, unknown>): boolean {
  if (typeof stored !== 'object' || stored === null) return false;
  return Object.entries(declared).every(([key, value]) => isDeepStrictEqual((stored as Record<string, unknown>)[key], value));
}

/** A Mongoose model (or one of `TenantModels`): only its driver collection is used. */
type IndexedModel = { readonly collection: object };

/**
 * ADR-0082 §2, §6 phase B: the Atlas Search indexes of the tickets and the messages where the tenant in context lives, each on its own collection
 * (`TICKETS_SEARCH_INDEX` on the tickets, `MESSAGES_SEARCH_INDEX` on the messages). The model may be one of `TenantModels`, so it is got ready first and resolves to the tenant's location (ADR-0030 §2: a tenant with a database of its own gets
 * its indexes there); outside a tenant it fails closed. An index name it was not given is a bug of the caller, refused before reaching a store.
 *
 * It sits outside `TenantScopedCollection` on purpose: listing, creating and updating a search index is DDL on the collection, which no tenant owns. It
 * reads no document and writes none, so there is no tenant filter to add and nothing to check against the tenant. Indexes are created or updated, never
 * dropped: choosing the text indexes again leaves the Atlas indexes in place.
 */
export class MongoSearchIndexCatalog implements SearchIndexCatalog {
  /** The model whose collection holds each index, by index name. */
  private readonly models: ReadonlyMap<string, IndexedModel>;

  /** The models of the tickets and of the messages, each taken directly (the chokepoint gate follows a raw handle only into a constructor's arguments). */
  constructor(tickets: IndexedModel, messages: IndexedModel) {
    this.models = new Map([
      [TICKETS_SEARCH_INDEX.name, tickets],
      [MESSAGES_SEARCH_INDEX.name, messages],
    ]);
  }

  async available(): Promise<boolean> {
    try {
      await Promise.all([...new Set(this.models.values())].map(async (model) => (await this.commandsOf(model)).listSearchIndexes().toArray()));
      return true;
    } catch (error) {
      if (isSearchUnavailable(error)) return false;
      throw error;
    }
  }

  async ensure(index: SearchIndexDefinition): Promise<void> {
    const model = this.modelOf(index.name);
    const commands = await this.commandsOf(model);
    try {
      const [existing] = await commands.listSearchIndexes(index.name).toArray();
      const definition = { ...index.definition };
      if (existing === undefined || GONE.has(existing.status)) {
        await commands.createSearchIndex({ name: index.name, type: 'search', definition });
        return;
      }
      // A FAILED build is not retried by Atlas: the same definition is issued again so that choosing Atlas again repairs it (T4 review).
      if (existing.status === 'FAILED' || !sameDefinition(existing.latestDefinition, definition)) await commands.updateSearchIndex(index.name, definition);
    } catch (error) {
      if (isSearchUnavailable(error)) throw new SearchUnavailableError({ cause: error });
      throw error;
    }
  }

  async status(name: string): Promise<SearchIndexStatus> {
    const model = this.modelOf(name);
    try {
      return statusOf((await (await this.commandsOf(model)).listSearchIndexes(name).toArray())[0]);
    } catch (error) {
      if (isSearchUnavailable(error)) return 'missing';
      throw error;
    }
  }

  private modelOf(name: string): IndexedModel {
    const model = this.models.get(name);
    if (model === undefined) throw new Error(`No collection is declared for the search index ${name}`);
    return model;
  }

  private async commandsOf(model: IndexedModel): Promise<SearchIndexCommands> {
    await readyFor(model);
    return model.collection as SearchIndexCommands;
  }
}
