import type { Model } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { TenantContext, TenantContextError } from '../../tenancy/tenant-context.js';
import { SearchUnavailableError } from '../search-unavailable.js';
import { TenantIsolationError, TenantScopedCollection } from '../tenant-scoped-collection.js';
import type { ScopedSearch } from '../tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../uuid-binary.js';

interface TicketDoc {
  _id: unknown;
  tenantId: unknown;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000a9';
const T1 = '00000000-0000-7000-8000-0000000000c1';

/** A model whose driver collection records every pipeline it is handed and answers the rows given (or fails with `failure`). */
function stubModel(rows: ReadonlyArray<Record<string, unknown>> = [], failure?: Error) {
  const calls: Array<{ pipeline: unknown[]; options: unknown }> = [];
  const model = {
    collection: {
      aggregate(pipeline: unknown[], options?: unknown) {
        calls.push({ pipeline, options });
        return { toArray: () => (failure === undefined ? Promise.resolve(rows) : Promise.reject(failure)) };
      },
    },
  } as unknown as Model<TicketDoc>;
  return { model, calls };
}

const search: ScopedSearch = {
  index: 'tickets_search',
  should: [
    { kind: 'text', path: ['pii.subject', 'pii.excerpt'], query: 'printer jam', fuzzy: { maxEdits: 1 } },
    { kind: 'autocomplete', path: 'pii.subject', query: 'printer jam' },
    { kind: 'equals', path: 'number', value: 'printer jam' },
  ],
  productIds: [PRODUCT],
  limit: 1000,
};

describe('TenantScopedCollection.searchIds', () => {
  const tenants = new TenantContext();
  const inA = <T>(work: () => Promise<T>): Promise<T> => tenants.run(TEST_TENANT_ID, work);

  // ADR-0082 §4: the one aggregation the chokepoint runs, built by itself from typed values, exactly `[$search, $project, $limit]`.
  it('builds exactly the fixed pipeline, with the tenant of the context and the products as filters', async () => {
    const { model, calls } = stubModel();
    await inA(() => new TenantScopedCollection(model, tenants).searchIds(search));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.pipeline).toEqual([
      {
        $search: {
          index: 'tickets_search',
          compound: {
            filter: [
              { equals: { path: 'tenantId', value: toBinary(TEST_TENANT_ID) } },
              { in: { path: 'productId', value: [toBinary(PRODUCT)] } },
            ],
            should: [
              { text: { path: ['pii.subject', 'pii.excerpt'], query: 'printer jam', fuzzy: { maxEdits: 1 } } },
              { autocomplete: { path: 'pii.subject', query: 'printer jam' } },
              { equals: { path: 'number', value: 'printer jam' } },
            ],
            minimumShouldMatch: 1,
          },
        },
      },
      { $project: { _id: 1, tenantId: 1, score: { $meta: 'searchScore' } } },
      { $limit: 1000 },
    ]);
  });

  // ADR-0082 §6 phase B: an index without a product field (the messages) filters by the tenant alone; the caller applies the scope when it reads the hits again.
  it('builds the same fixed pipeline with the tenant as the only filter when the products are not an index filter (null)', async () => {
    const { model, calls } = stubModel();
    const messages: ScopedSearch = { index: 'messages_search', should: [{ kind: 'text', path: ['pii.body'], query: 'printer jam', fuzzy: { maxEdits: 1 } }], productIds: null, limit: 1000 };
    await inA(() => new TenantScopedCollection(model, tenants).searchIds(messages));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.pipeline).toEqual([
      {
        $search: {
          index: 'messages_search',
          compound: {
            filter: [{ equals: { path: 'tenantId', value: toBinary(TEST_TENANT_ID) } }],
            should: [{ text: { path: ['pii.body'], query: 'printer jam', fuzzy: { maxEdits: 1 } } }],
            minimumShouldMatch: 1,
          },
        },
      },
      { $project: { _id: 1, tenantId: 1, score: { $meta: 'searchScore' } } },
      { $limit: 1000 },
    ]);
  });

  // ADR-0104 §6: a restricted search of the messages filters by their visibility too, as an index filter after the tenant and the products.
  it('adds exact filters of the index after the tenant and the products, copying only their typed fields', async () => {
    const { model, calls } = stubModel();
    const smuggled = { path: 'visibility', value: 'PUBLIC', extra: { $where: 'x' } } as unknown as { path: string; value: string };
    await inA(() => new TenantScopedCollection(model, tenants).searchIds({ ...search, index: 'messages_search', equals: [smuggled] }));
    const stage = calls[0]?.pipeline[0] as { $search: { compound: { filter: unknown[] } } };
    expect(stage.$search.compound.filter).toEqual([
      { equals: { path: 'tenantId', value: toBinary(TEST_TENANT_ID) } },
      { in: { path: 'productId', value: [toBinary(PRODUCT)] } },
      { equals: { path: 'visibility', value: 'PUBLIC' } },
    ]);
  });

  it('refuses an exact filter on the tenant: the chokepoint owns it, and the caller can never name it', async () => {
    const { model, calls } = stubModel();
    await expect(inA(() => new TenantScopedCollection(model, tenants).searchIds({ ...search, equals: [{ path: 'tenantId', value: 'x' }] }))).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it('keeps the tenant of the context when the products are not an index filter: another context searches another tenant', async () => {
    const { model, calls } = stubModel();
    await tenants.run(OTHER_TENANT_ID, () => new TenantScopedCollection(model, tenants).searchIds({ ...search, productIds: null }));
    const stage = calls[0]?.pipeline[0] as { $search: { compound: { filter: Array<{ equals?: { value: unknown } }> } } };
    expect(stage.$search.compound.filter).toHaveLength(1);
    expect(fromBinary(stage.$search.compound.filter[0]?.equals?.value as never)).toBe(OTHER_TENANT_ID);
  });

  it('takes the tenant from the context only: another context searches another tenant', async () => {
    const { model, calls } = stubModel();
    await tenants.run(OTHER_TENANT_ID, () => new TenantScopedCollection(model, tenants).searchIds(search));
    const stage = calls[0]?.pipeline[0] as { $search: { compound: { filter: Array<{ equals?: { value: unknown } }> } } };
    expect(fromBinary(stage.$search.compound.filter[0]?.equals?.value as never)).toBe(OTHER_TENANT_ID);
  });

  it('copies only the typed fields of a clause: extra keys smuggled in at runtime never reach the pipeline', async () => {
    const { model, calls } = stubModel();
    const smuggled = { kind: 'text', path: ['pii.subject'], query: 'x', $lookup: { from: 'contacts' }, score: { boost: { value: 9 } } } as never;
    await inA(() => new TenantScopedCollection(model, tenants).searchIds({ ...search, should: [smuggled] }));
    const stage = calls[0]?.pipeline[0] as { $search: { compound: { should: unknown[] } } };
    expect(stage.$search.compound.should).toEqual([{ text: { path: ['pii.subject'], query: 'x' } }]);
    expect(calls[0]?.pipeline).toHaveLength(3);
  });

  it.each([
    ['an equals on the tenant', { kind: 'equals', path: 'tenantId', value: 'x' }],
    ['a text clause over the tenant', { kind: 'text', path: ['pii.subject', 'tenantId'], query: 'x' }],
    ['an autocomplete over a field of the tenant', { kind: 'autocomplete', path: 'tenantId.x', query: 'x' }],
  ])('refuses %s before reaching the store: the caller cannot name the tenant', async (_, clause) => {
    const { model, calls } = stubModel();
    await expect(inA(() => new TenantScopedCollection(model, tenants).searchIds({ ...search, should: [clause as never] }))).rejects.toThrow(TenantIsolationError);
    expect(calls).toHaveLength(0);
  });

  it('fails closed: without a tenant in context it throws before reaching the store', async () => {
    const { model, calls } = stubModel();
    await expect(new TenantScopedCollection(model, tenants).searchIds(search)).rejects.toThrow(TenantContextError);
    expect(calls).toHaveLength(0);
  });

  it('answers the ids and scores of the rows, each proved to be the tenant of the context', async () => {
    const rows = [{ _id: toBinary(T1), tenantId: toBinary(TEST_TENANT_ID), score: 2.5 }];
    const found = await inA(() => new TenantScopedCollection(stubModel(rows).model, tenants).searchIds(search));
    expect(found.map((row) => [fromBinary(row._id), row.score])).toEqual([[T1, 2.5]]);
    expect(found[0]).not.toHaveProperty('tenantId');
  });

  it('refuses a row of another tenant, as every other read does', async () => {
    const rows = [{ _id: toBinary(T1), tenantId: toBinary(OTHER_TENANT_ID), score: 1 }];
    await expect(inA(() => new TenantScopedCollection(stubModel(rows).model, tenants).searchIds(search))).rejects.toThrow(TenantIsolationError);
  });

  it('answers nothing without reaching the store when no product is visible', async () => {
    const { model, calls } = stubModel();
    expect(await inA(() => new TenantScopedCollection(model, tenants).searchIds({ ...search, productIds: [] }))).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it.each([0, -1, 1.5])('refuses a limit of %s: a bug, never input', async (limit) => {
    const { model, calls } = stubModel();
    await expect(inA(() => new TenantScopedCollection(model, tenants).searchIds({ ...search, limit }))).rejects.toThrow(RangeError);
    expect(calls).toHaveLength(0);
  });

  it('turns a store without search into SearchUnavailableError, keeping the cause', async () => {
    const absent = Object.assign(new Error("Unrecognized pipeline stage name: '$search'"), { code: 40324 });
    const failure = await inA(() => new TenantScopedCollection(stubModel([], absent).model, tenants).searchIds(search)).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SearchUnavailableError);
    expect((failure as Error).cause).toBe(absent);
  });

  it('lets any other store failure through unchanged', async () => {
    const network = Object.assign(new Error('connection reset'), { code: 6 });
    await expect(inA(() => new TenantScopedCollection(stubModel([], network).model, tenants).searchIds(search))).rejects.toBe(network);
  });
});
