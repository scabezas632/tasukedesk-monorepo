import type { Model } from 'mongoose';
import type { TenantId } from '../../kernel/tenant-id.js';
import type { TenantContext } from '../tenancy/tenant-context.js';
import { SearchUnavailableError, isSearchUnavailable } from './search-unavailable.js';
import { readyFor } from './tenant-models.js';
import { fromBinary, toBinary } from './uuid-binary.js';
import type { Binary } from './uuid-binary.js';

/** The field every document of a tenant-scoped collection carries (ADR-0030), a BSON UUID like every other id. */
export const TENANT_FIELD = 'tenantId';

/**
 * A bug, never input: a caller named the tenant in a filter, an update, a projection or a document (only the context decides it), or the store
 * answered with a document of another tenant. Fails closed, like a missing tenant (`TenantContextError`).
 */
export class TenantIsolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TenantIsolationError';
  }
}

type Clause = Record<string, unknown>;

/** The relevance of a `$text` match (ADR-0082): projected under a name of the caller's and sorted by, `{ score: { $meta: 'textScore' } }`. */
export type TextScore = { readonly $meta: 'textScore' };

export interface ScopedFindOptions {
  readonly projection?: Clause;
  readonly sort?: Record<string, 1 | -1 | TextScore>;
  readonly limit?: number;
  /** ADR-0161 §9: how text sorts and compares (`{ locale: 'es', strength: 1 }`: ignoring case and accents); the order of the store when absent. */
  readonly collation?: ScopedCollation;
}

/** The collation of an operation: a locale and how much of a difference counts (1: letters only, not accents nor case). */
export interface ScopedCollation {
  readonly locale: string;
  readonly strength?: 1 | 2 | 3 | 4 | 5;
}

export interface ScopedAggregateOptions {
  readonly collation?: ScopedCollation;
  /** A sort over many documents may need the disk; the store refuses it past 100 MB otherwise. */
  readonly allowDiskUse?: boolean;
}

/** The stages that read a collection the chokepoint does not scope, or write one: refused in any pipeline, nested ones included (`$facet`, `$unionWith`'s own pipeline). */
const FORBIDDEN_STAGES: ReadonlySet<string> = new Set(['$lookup', '$unionWith', '$graphLookup', '$out', '$merge', '$documents', '$collStats', '$indexStats', '$currentOp', '$listSessions', '$changeStream']);

/**
 * One clause of a search (ADR-0082 §4), as typed data the chokepoint turns into an Atlas Search operator itself: `text` (with typo tolerance),
 * `autocomplete` (a prefix) or `equals` (an exact token, a ticket number). The caller never hands an operator, a stage or the tenant.
 */
export type SearchClause =
  | { readonly kind: 'text'; readonly path: readonly string[]; readonly query: string; readonly fuzzy?: { readonly maxEdits: 1 | 2 } }
  | { readonly kind: 'autocomplete'; readonly path: string; readonly query: string }
  | { readonly kind: 'equals'; readonly path: string; readonly value: string };

/** A search over one Atlas Search index: the documents of the products given that match at least one clause, best first, at most `limit`. */
export interface ScopedSearch {
  readonly index: string;
  readonly should: readonly [SearchClause, ...SearchClause[]];
  /**
   * The products the actor may see (ids), a filter of the index like the tenant. None visible: nothing to search. `null`: the index has no product field (the
   * messages, ADR-0082 §6), so the tenant is the only filter and the caller applies the scope when it reads the hits again through this chokepoint.
   */
  readonly productIds: readonly string[] | null;
  /**
   * Exact filters of the index besides the tenant and the products (ADR-0104 §6: the `visibility` of a message, a `token` field), each an `equals` the chokepoint
   * builds itself after the tenant's. Never the tenant: naming it is a bug of the caller, refused before reaching the store.
   */
  readonly equals?: readonly { readonly path: string; readonly value: string }[];
  readonly limit: number;
}

/** A document a search found: its id and its relevance (`searchScore`). The caller reads it again through `find`, which applies everything else. */
export interface SearchHit {
  readonly _id: Binary;
  readonly score: number;
}

export interface ScopedUpdateResult {
  readonly matchedCount: number;
}

export interface ScopedFindOneAndUpdateOptions {
  readonly upsert?: boolean;
  /** Opts out of the transaction the connection hands to every operation of a unit of work: the change stays even when that work rolls back. */
  readonly outsideTransaction?: boolean;
}

/** A document as its repository writes it: everything but the tenant, which the collection stamps. */
export type UnscopedDoc<TDoc> = Omit<TDoc, typeof TENANT_FIELD>;

/** Does `value` (a filter, an update or a document, at any depth of `$and`/`$or`/`$set`...) name the tenant field? */
function namesTenant(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(namesTenant);
  if (typeof value !== 'object' || value === null || value.constructor !== Object) return false; // a Binary, a Date: data, not a clause
  return Object.entries(value).some(([key, inner]) => key === TENANT_FIELD || key.startsWith(`${TENANT_FIELD}.`) || (key.startsWith('$') && namesTenant(inner)));
}

function refuseTenant(what: string, value: unknown): void {
  if (namesTenant(value)) throw new TenantIsolationError(`A ${what} of a tenant-scoped collection must not name the tenant: the context decides it`);
}

/** The first forbidden stage anywhere in a pipeline (a stage is any object key that starts with `$` and is one of `FORBIDDEN_STAGES`, at any depth), `undefined` when there is none. */
function forbiddenStageIn(value: unknown): string | undefined {
  if (Array.isArray(value)) return value.map(forbiddenStageIn).find((found) => found !== undefined);
  if (typeof value !== 'object' || value === null || value.constructor !== Object) return undefined;
  for (const [key, inner] of Object.entries(value)) {
    if (FORBIDDEN_STAGES.has(key)) return key;
    const nested = forbiddenStageIn(inner);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

/** `{ $meta: ... }`: a value the store computes (the text score), neither an inclusion nor an exclusion, so it sits next to either kind. */
function isMeta(value: unknown): boolean {
  return typeof value === 'object' && value !== null && value.constructor === Object && Object.keys(value).length === 1 && '$meta' in value;
}

/**
 * An inclusion projection (anything but `0`/`false` besides `_id`) also reads the tenant, so every document returned is checked; an exclusion one may
 * not drop it. An empty one, or one of `$meta` values alone, reads whole documents, tenant included, so it passes through unchanged.
 */
function withTenant(projection: Clause | undefined): Clause | undefined {
  if (projection === undefined) return undefined;
  refuseTenant('projection', projection);
  const included = (value: unknown): boolean => value !== 0 && value !== false;
  const fields = Object.entries(projection).filter(([, value]) => !isMeta(value));
  const others = fields.filter(([key]) => key !== '_id');
  const id = fields.find(([key]) => key === '_id');
  const inclusion = others.length === 0 ? id !== undefined && included(id[1]) : others.some(([, value]) => included(value)); // `{ _id: 1 }` alone includes
  return inclusion ? { ...projection, [TENANT_FIELD]: 1 } : projection;
}

/** The Atlas Search operator of a clause, built field by field: whatever else the value carries at runtime never reaches the store. */
function operatorOf(clause: SearchClause): Clause {
  const paths = typeof clause.path === 'string' ? [clause.path] : clause.path;
  refuseTenant('search clause', Object.fromEntries(paths.map((path) => [path, true])));
  switch (clause.kind) {
    case 'text':
      return { text: { path: [...clause.path], query: clause.query, ...(clause.fuzzy === undefined ? {} : { fuzzy: { maxEdits: clause.fuzzy.maxEdits } }) } };
    case 'autocomplete':
      return { autocomplete: { path: clause.path, query: clause.query } };
    case 'equals':
      return { equals: { path: clause.path, value: clause.value } };
  }
}

/**
 * The single chokepoint between a repository or a reader and a collection whose documents belong to a tenant (ADR-0030). It wraps both the Mongoose
 * model (queries that join the ambient transaction) and the driver collection (`driver`: the keyset pages that compare BSON UUIDs with `$lt`).
 *
 * - Every filter, update guard and upsert gets the tenant of the ambient `TenantContext`; every insert is stamped with it.
 * - Every document read back is checked against it (a projection is widened to read the tenant).
 * - Without a tenant in context every operation throws before reaching the store: it fails closed, it never falls back to a default.
 * - A caller cannot name the tenant itself, in a filter, an update, a projection or a document.
 * - The model may be one of `TenantModels`: the chokepoint gets its location ready first, so it reads and writes the database the tenant lives in.
 *
 * Use-case and port signatures do not change: the tenant is the context's, never an argument.
 */
export class TenantScopedCollection<TDoc extends object> {
  /**
   * The driver collection with the same scoping: `find`, `each`, `findOne` and `countDocuments` only. `countDocuments` may stop at a `limit` (ADR-0064 §5: a capped count), which
   * only caps what the tenant's filter matches. `each` visits the documents one at a time through a cursor (a sum over many, ADR-0072 §10), each proved to be the
   * tenant's before `visit` sees it. No pipeline is offered: an aggregation stage (`$lookup`, `$unionWith`) could read without the tenant's filter (the one
   * fixed pipeline is `searchIds`); `aggregate` is the one place a caller hands stages, with the tenant's `$match` always first and no stage that reads another collection.
   */
  readonly driver: {
    find(filter: Clause, options?: ScopedFindOptions): Promise<TDoc[]>;
    each(filter: Clause, options: Pick<ScopedFindOptions, 'projection' | 'sort'>, visit: (doc: TDoc) => void): Promise<void>;
    findOne(filter: Clause, options?: Pick<ScopedFindOptions, 'projection'>): Promise<TDoc | null>;
    countDocuments(filter: Clause, options?: { readonly limit?: number }): Promise<number>;
    /**
     * ADR-0161 §9: an aggregation over the documents of the tenant that match `filter`. The chokepoint builds the pipeline: the scoped `filter` as the first `$match`
     * (the tenant included), then the caller's `stages`; a stage that reads or writes another collection (`$lookup`, `$unionWith`, `$graphLookup`, `$out`, `$merge`,
     * at any depth) or that names the tenant is refused before reaching the store. What comes back may be reshaped by the stages (a `$group`), so the tenant of a
     * document is proved when it is still there, never required: the isolation is the first `$match`.
     */
    aggregate<TOut extends object = TDoc>(filter: Clause, stages: readonly Clause[], options?: ScopedAggregateOptions): Promise<TOut[]>;
  };

  constructor(
    private readonly model: Model<TDoc>,
    private readonly tenants: TenantContext,
  ) {
    this.driver = {
      find: async (filter, options = {}) => {
        const tenantId = await this.located();
        const projection = withTenant(options.projection);
        const docs = await this.model.collection
          .find(this.scoped(filter, tenantId) as never, { ...(projection === undefined ? {} : { projection }), ...(options.sort === undefined ? {} : { sort: options.sort }), ...(options.limit === undefined ? {} : { limit: options.limit }), ...(options.collation === undefined ? {} : { collation: { ...options.collation } }) })
          .toArray();
        return this.owned(docs as unknown as TDoc[], tenantId);
      },
      each: async (filter, options, visit) => {
        const tenantId = await this.located();
        const projection = withTenant(options.projection);
        const cursor = this.model.collection.find(this.scoped(filter, tenantId) as never, { ...(projection === undefined ? {} : { projection }), ...(options.sort === undefined ? {} : { sort: options.sort }) });
        for await (const doc of cursor) for (const owned of this.owned([doc as unknown as TDoc], tenantId)) visit(owned);
      },
      findOne: async (filter, options = {}) => {
        const tenantId = await this.located();
        const projection = withTenant(options.projection);
        const doc = await this.model.collection.findOne(this.scoped(filter, tenantId) as never, projection === undefined ? {} : { projection });
        return doc === null ? null : (this.owned([doc as unknown as TDoc], tenantId)[0] ?? null);
      },
      countDocuments: async (filter, options = {}) => {
        const tenantId = await this.located();
        return this.model.collection.countDocuments(this.scoped(filter, tenantId), options.limit === undefined ? {} : { limit: options.limit });
      },
      aggregate: async <TOut extends object = TDoc>(filter: Clause, stages: readonly Clause[], options: ScopedAggregateOptions = {}): Promise<TOut[]> => {
        const tenantId = await this.located();
        refuseTenant('stage', stages);
        const forbidden = forbiddenStageIn(stages);
        if (forbidden !== undefined) throw new TenantIsolationError(`The stage ${forbidden} of an aggregation could read or write without the tenant of the context`);
        const pipeline = [{ $match: this.scoped(filter, tenantId) }, ...stages];
        const rows = await this.model.collection
          .aggregate(pipeline, { ...(options.collation === undefined ? {} : { collation: { ...options.collation } }), ...(options.allowDiskUse === true ? { allowDiskUse: true } : {}) })
          .toArray();
        for (const row of rows) {
          const owner = (row as Record<string, unknown>)[TENANT_FIELD] as Binary | null | undefined;
          if (owner !== undefined && owner !== null && fromBinary(owner) !== tenantId) throw new TenantIsolationError('The store returned a document of another tenant');
        }
        return rows as unknown as TOut[];
      },
    };
  }

  /** The tenant of the work in progress, for a key that must embed it (a per-tenant sentinel). Throws without one. */
  tenantId(): TenantId {
    return this.tenants.current();
  }

  /** The tenant of the work in progress, once the location of its data is ready (ADR-0030 §2: a model of `TenantModels` resolves to it). */
  private async located(): Promise<TenantId> {
    const tenantId = this.tenantId();
    await readyFor(this.model);
    return tenantId;
  }

  /**
   * The one aggregation the chokepoint runs (ADR-0082 §4): Atlas Search exists only as a `$search` stage, so this builds the whole pipeline itself, exactly
   * `[$search, $project, $limit]`, from typed values. Isolation holds as everywhere else: the tenant of the context is an `equals` filter inside `$search`
   * (an index filter, not a post-filter) that the caller can neither name nor replace; no stage reads another collection (no `$lookup`, `$unionWith`); only
   * ids come back, each proved to be the tenant's (`owned`), and the caller reads them again with `find`, which scopes them once more.
   * Without products (`productIds: null`) isolation between tenants is the same: the tenant filter is still there and never removable; what the products
   * narrowed (the scope of the agent) the caller applies on that read-back, so a hit of a product the agent may not see is found but never shown.
   *
   * It runs on the driver collection, which never joins the ambient transaction: `$search` cannot run inside one, and a read needs none. A store
   * without search fails with `SearchUnavailableError`.
   */
  async searchIds(search: ScopedSearch): Promise<SearchHit[]> {
    const tenantId = await this.located();
    if (!Number.isInteger(search.limit) || search.limit < 1) throw new RangeError('A search limit is a positive integer');
    const should = search.should.map(operatorOf);
    const equals = (search.equals ?? []).map(({ path, value }) => {
      if (path === TENANT_FIELD) throw new TenantIsolationError('A search names the tenant as a filter: the chokepoint owns it');
      return { equals: { path: String(path), value: String(value) } }; // the typed fields only: nothing smuggled in reaches the pipeline
    });
    if (search.productIds !== null && search.productIds.length === 0) return [];
    const tenant = { equals: { path: TENANT_FIELD, value: toBinary(tenantId) } };
    const pipeline = [
      {
        $search: {
          index: search.index,
          compound: {
            filter: [...(search.productIds === null ? [tenant] : [tenant, { in: { path: 'productId', value: search.productIds.map(toBinary) } }]), ...equals],
            should,
            minimumShouldMatch: 1,
          },
        },
      },
      { $project: { _id: 1, [TENANT_FIELD]: 1, score: { $meta: 'searchScore' } } },
      { $limit: search.limit },
    ];
    let rows: Array<{ _id: Binary; [TENANT_FIELD]: Binary; score: number }>;
    try {
      rows = (await this.model.collection.aggregate(pipeline).toArray()) as typeof rows;
    } catch (error) {
      if (isSearchUnavailable(error)) throw new SearchUnavailableError({ cause: error });
      throw error;
    }
    return this.owned(rows, tenantId).map((row) => ({ _id: row._id, score: row.score }));
  }

  /** `readPreference: 'primary'`: a read that must see every write the primary acknowledged, whatever the connection's preference is (D32). */
  async findOne(filter: Clause, options: Pick<ScopedFindOptions, 'projection' | 'sort'> & { readonly readPreference?: 'primary' } = {}): Promise<TDoc | null> {
    const tenantId = await this.located();
    let query = this.model.findOne(this.scoped(filter, tenantId) as never, withTenant(options.projection) as never);
    if (options.sort !== undefined) query = query.sort(options.sort);
    if (options.readPreference !== undefined) query = query.read(options.readPreference);
    const doc = await query.lean<TDoc>().exec();
    return doc === null ? null : (this.owned([doc], tenantId)[0] ?? null);
  }

  async find(filter: Clause, options: ScopedFindOptions = {}): Promise<TDoc[]> {
    const tenantId = await this.located();
    let query = this.model.find(this.scoped(filter, tenantId) as never, withTenant(options.projection) as never);
    if (options.sort !== undefined) query = query.sort(options.sort);
    if (options.limit !== undefined) query = query.limit(options.limit);
    return this.owned(await query.lean<TDoc[]>().exec(), tenantId);
  }

  async countDocuments(filter: Clause): Promise<number> {
    const tenantId = await this.located();
    return this.model.countDocuments(this.scoped(filter, tenantId) as never).exec();
  }

  /** A conditional update or an upsert. The tenant is part of the filter, so an upsert inserts it too and never matches another tenant's document. */
  async updateOne(filter: Clause, update: Clause, options: { readonly upsert?: boolean } = {}): Promise<ScopedUpdateResult> {
    const tenantId = await this.located();
    refuseTenant('update', update);
    const result = await this.model.updateOne(this.scoped(filter, tenantId) as never, update, options.upsert === true ? { upsert: true } : {}).exec();
    return { matchedCount: result.matchedCount };
  }

  /** Updates every document of the tenant of the context that matches, joining the ambient transaction. The tenant is part of the filter, so another tenant's never matches. */
  async updateMany(filter: Clause, update: Clause): Promise<ScopedUpdateResult> {
    const tenantId = await this.located();
    refuseTenant('update', update);
    const result = await this.model.updateMany(this.scoped(filter, tenantId) as never, update).exec();
    return { matchedCount: result.matchedCount };
  }

  /**
   * An atomic update that answers the document as it is after it (`$inc` on a counter), or null when nothing matched and nothing was upserted. The tenant is part of
   * the filter, so an upsert inserts it too and never matches another tenant's document.
   */
  async findOneAndUpdate(filter: Clause, update: Clause, options: ScopedFindOneAndUpdateOptions = {}): Promise<TDoc | null> {
    const tenantId = await this.located();
    refuseTenant('update', update);
    const doc = await this.model
      .findOneAndUpdate(this.scoped(filter, tenantId) as never, update, { upsert: options.upsert === true, returnDocument: 'after', ...(options.outsideTransaction === true ? { session: null } : {}) })
      .lean<TDoc>()
      .exec();
    return doc === null ? null : (this.owned([doc], tenantId)[0] ?? null);
  }

  /** Deletes one document of the tenant of the context, joining the ambient transaction. Another tenant's never matches. */
  async deleteOne(filter: Clause): Promise<{ readonly deletedCount: number }> {
    const tenantId = await this.located();
    const result = await this.model.deleteOne(this.scoped(filter, tenantId) as never).exec();
    return { deletedCount: result.deletedCount };
  }

  /** Deletes every document of the tenant of the context that matches, joining the ambient transaction. Another tenant's never matches. */
  async deleteMany(filter: Clause): Promise<{ readonly deletedCount: number }> {
    const tenantId = await this.located();
    const result = await this.model.deleteMany(this.scoped(filter, tenantId) as never).exec();
    return { deletedCount: result.deletedCount };
  }

  /** Inserts documents of the tenant of the context, joining the ambient transaction. */
  async create(docs: ReadonlyArray<UnscopedDoc<TDoc>>): Promise<void> {
    const tenantId = await this.located();
    refuseTenant('document', docs);
    await this.model.create(docs.map((doc) => ({ ...doc, [TENANT_FIELD]: toBinary(tenantId) })) as never);
  }

  private scoped(filter: Clause, tenantId: TenantId): Clause {
    refuseTenant('filter', filter);
    return { ...filter, [TENANT_FIELD]: toBinary(tenantId) };
  }

  /** The store answered with the tenant in the filter; this proves it again, so a mistake in the scoping can never hand over another tenant's document. */
  private owned<T>(docs: T[], tenantId: TenantId): T[] {
    for (const doc of docs) {
      const owner = (doc as Record<string, unknown>)[TENANT_FIELD] as Binary | null | undefined;
      if (owner == null || fromBinary(owner) !== tenantId) throw new TenantIsolationError('The store returned a document of another tenant');
    }
    return docs;
  }
}
