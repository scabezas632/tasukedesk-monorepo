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


const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The keys atlas-local 8.3.13 adds inside a string field when it lists a definition it built, with the default it gives them. A stored key the declaration
 * does not have is a difference unless it is one of these with this value: an option the declaration dropped is never read as the same (C3 review).
 */
const ATLAS_DEFAULTS: Readonly<Record<string, unknown>> = { indexOptions: 'offsets', store: true, norms: 'include' };

/** Whether a stored key the declaration does not have is only a default Atlas added. */
const isAtlasDefault = (key: string, value: unknown): boolean => Object.hasOwn(ATLAS_DEFAULTS, key) && isDeepStrictEqual(value, ATLAS_DEFAULTS[key]);

/**
 * Whether `stored` is `declared`, both ways and at any depth: each declared key equal in the stored object, each stored key declared (except a default Atlas
 * adds, `ATLAS_DEFAULTS`), and each declared list (the types of a field) the same length, its items in any order.
 */
function covers(stored: unknown, declared: unknown): boolean {
  if (Array.isArray(declared)) {
    if (!Array.isArray(stored) || stored.length !== declared.length) return false;
    const left = [...(stored as unknown[])];
    return declared.every((item) => {
      const at = left.findIndex((candidate) => covers(candidate, item));
      return at !== -1 && left.splice(at, 1).length === 1;
    });
  }
  if (!isRecord(declared)) return isDeepStrictEqual(stored, declared);
  if (!isRecord(stored)) return false;
  const undeclared = Object.entries(stored).filter(([name]) => !Object.hasOwn(declared, name));
  return undeclared.every(([name, value]) => isAtlasDefault(name, value)) && Object.entries(declared).every(([name, value]) => covers(stored[name], value));
}

/**
 * Whether the index already has `declared` (ADR-0082 phase C: one comparison for `ensure` and `status`, so an index read as `ready` is never rebuilt and one
 * read as `outdated` is): Atlas lists the definition it built with its own defaults and order (`covers`), so ensuring an unchanged definition never rebuilds
 * the index; anything declared that differs or is missing, or stored and no longer declared, updates it.
 */
function sameDefinition(stored: unknown, declared: Record<string, unknown>): boolean {
  return isRecord(stored) && covers(stored, declared);
}

/** Where `listed` stands against `declared`, by the same `sameDefinition` that `ensure` updates an index by. */
function statusOf(listed: ListedSearchIndex | undefined, declared: Record<string, unknown>): SearchIndexStatus {
  if (listed === undefined || GONE.has(listed.status)) return 'missing';
  if (listed.status === 'FAILED') return 'failed';
  // READY, or BUILDING/STALE while a previous definition still answers: outdated when it is not the declared one (ADR-0082 phase C; searches use `$text`).
  if (listed.status !== 'READY' && listed.queryable !== true) return 'building';
  return sameDefinition(listed.latestDefinition, declared) ? 'ready' : 'outdated';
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

  async status(index: SearchIndexDefinition): Promise<SearchIndexStatus> {
    const model = this.modelOf(index.name);
    try {
      return statusOf((await (await this.commandsOf(model)).listSearchIndexes(index.name).toArray())[0], { ...index.definition });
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
