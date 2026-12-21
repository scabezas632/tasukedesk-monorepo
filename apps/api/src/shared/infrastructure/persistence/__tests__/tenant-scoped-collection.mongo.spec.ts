import { Schema } from 'mongoose';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { TenantContext, TenantContextError } from '../../tenancy/tenant-context.js';
import { SearchUnavailableError } from '../search-unavailable.js';
import { TenantIsolationError, TenantScopedCollection } from '../tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../uuid-binary.js';
import type { Binary } from '../uuid-binary.js';

interface ThingDoc {
  _id: Binary;
  name: string;
  count: number;
  tenantId: Binary;
}

const ThingSchema = new Schema<ThingDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    name: { type: String, required: true },
    count: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
  },
  { collection: 'things', versionKey: false, timestamps: false },
);
// A text index that starts with the tenant, like every index of a tenant-scoped collection (ADR-0082 §4): `$text` needs equality on that prefix.
ThingSchema.index({ tenantId: 1, name: 'text' });

const A1 = '00000000-0000-7000-8000-0000000000a1';
const A2 = '00000000-0000-7000-8000-0000000000a2';
const B1 = '00000000-0000-7000-8000-0000000000b1';

describe('TenantScopedCollection', () => {
  let db: TestDatabase;
  let model: Model<ThingDoc>;
  const tenants = new TenantContext();
  let things: TenantScopedCollection<ThingDoc>;
  const inA = <T>(work: () => Promise<T>): Promise<T> => tenants.run(TEST_TENANT_ID, work);
  const inB = <T>(work: () => Promise<T>): Promise<T> => tenants.run(OTHER_TENANT_ID, work);
  const ids = (docs: ReadonlyArray<{ _id: Binary }>): string[] => docs.map((doc) => fromBinary(doc._id)).sort();

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<ThingDoc>('Thing', ThingSchema);
    await model.init();
    things = new TenantScopedCollection(model, tenants);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await model.deleteMany({});
    await inA(() => things.create([{ _id: toBinary(A1), name: 'one', count: 1 }, { _id: toBinary(A2), name: 'two', count: 2 }]));
    await inB(() => things.create([{ _id: toBinary(B1), name: 'one', count: 1 }]));
  });

  it('stamps the tenant of the context on every inserted document', async () => {
    const stored = await model.find().lean<ThingDoc[]>();
    expect(stored.map((doc) => [fromBinary(doc._id), fromBinary(doc.tenantId)]).sort()).toEqual([
      [A1, TEST_TENANT_ID],
      [A2, TEST_TENANT_ID],
      [B1, OTHER_TENANT_ID],
    ]);
  });

  it('reads only the documents of the tenant of the context, through the model and through the driver', async () => {
    expect(ids(await inA(() => things.find({ name: 'one' })))).toEqual([A1]);
    expect(ids(await inB(() => things.find({})))).toEqual([B1]);
    expect(await inB(() => things.findOne({ _id: toBinary(A1) }))).toBeNull();
    expect(await inA(() => things.countDocuments({}))).toBe(2);
    expect(ids(await inA(() => things.driver.find({}, { sort: { _id: -1 }, limit: 10 })))).toEqual([A1, A2]);
    expect(await inB(() => things.driver.findOne({ _id: toBinary(A2) }))).toBeNull();
    expect(ids(await inB(() => things.driver.find({ count: { $gte: 0 } })))).toEqual([B1]);
    expect(await inA(() => things.driver.countDocuments({ _id: { $ne: toBinary(A1) } }))).toBe(1);
    expect(await inB(() => things.driver.countDocuments({}))).toBe(1);
  });

  // ADR-0072 §10: a sum over many documents reads them one at a time (a cursor), never all of them in memory, within the tenant of the context.
  it('visits the documents of the tenant of the context one at a time through the driver, with the projection asked for', async () => {
    const visit = async (inTenant: typeof inA, filter = {}) => {
      const seen: ThingDoc[] = [];
      await inTenant(() => things.driver.each(filter, { projection: { count: 1 } }, (doc) => void seen.push(doc)));
      return seen;
    };
    expect((await visit(inA)).map((doc) => [doc.count, doc.name]).sort()).toEqual([[1, undefined], [2, undefined]]);
    expect(ids(await visit(inB))).toEqual([B1]);
    expect(await visit(inB, { _id: toBinary(A1) })).toEqual([]);
    await expect(inA(() => things.driver.each({ tenantId: toBinary(OTHER_TENANT_ID) }, {}, () => undefined))).rejects.toThrow(TenantIsolationError);
  });

  // ADR-0064 §5: a capped count (the columns of the board stop counting at a cap). The limit caps what the tenant's filter matches, never widens it.
  it('caps a driver count at the limit asked for, still within the tenant of the context', async () => {
    expect(await inA(() => things.driver.countDocuments({}, { limit: 1 }))).toBe(1);
    expect(await inA(() => things.driver.countDocuments({}, { limit: 10 }))).toBe(2);
    expect(await inB(() => things.driver.countDocuments({}, { limit: 10 }))).toBe(1); // the other tenant's two are never counted
    expect(await inB(() => things.driver.countDocuments({ _id: toBinary(A1) }, { limit: 10 }))).toBe(0);
    await expect(inA(() => things.driver.countDocuments({ tenantId: toBinary(OTHER_TENANT_ID) }, { limit: 10 }))).rejects.toThrow(TenantIsolationError);
    await expect(things.driver.countDocuments({}, { limit: 10 })).rejects.toThrow(TenantContextError); // no tenant in context: fails closed
  });

  it('deletes one document of the tenant of the context only, and refuses a filter that names the tenant', async () => {
    expect(await inB(() => things.deleteOne({ _id: toBinary(A1) }))).toEqual({ deletedCount: 0 });
    expect(await inA(() => things.deleteOne({ _id: toBinary(A1) }))).toEqual({ deletedCount: 1 });
    expect(ids(await model.find().lean<ThingDoc[]>()).sort()).toEqual([A2, B1].sort());
    await expect(inA(() => things.deleteOne({ tenantId: toBinary(OTHER_TENANT_ID) }))).rejects.toBeInstanceOf(TenantIsolationError);
    await expect(things.deleteOne({ _id: toBinary(A2) })).rejects.toBeInstanceOf(TenantContextError);
  });

  it('deletes many documents of the tenant of the context only, and refuses a filter that names the tenant', async () => {
    expect(await inB(() => things.deleteMany({ _id: { $in: [toBinary(A1), toBinary(A2)] } }))).toEqual({ deletedCount: 0 });
    expect(await inA(() => things.deleteMany({}))).toEqual({ deletedCount: 2 });
    expect(ids(await model.find().lean<ThingDoc[]>())).toEqual([B1]);
    await expect(inA(() => things.deleteMany({ tenantId: toBinary(OTHER_TENANT_ID) }))).rejects.toBeInstanceOf(TenantIsolationError);
    await expect(things.deleteMany({})).rejects.toBeInstanceOf(TenantContextError);
  });

  it('updates many documents of the tenant of the context only, and refuses an update that names the tenant', async () => {
    expect(await inA(() => things.updateMany({ name: { $in: ['one', 'two'] } }, { $inc: { count: 10 } }))).toEqual({ matchedCount: 2 });
    expect((await model.find().lean<ThingDoc[]>()).map((doc) => [fromBinary(doc._id), doc.count]).sort()).toEqual([[A1, 11], [A2, 12], [B1, 1]]);
    await expect(inA(() => things.updateMany({}, { $set: { tenantId: toBinary(OTHER_TENANT_ID) } }))).rejects.toBeInstanceOf(TenantIsolationError);
    await expect(things.updateMany({}, { $inc: { count: 1 } })).rejects.toBeInstanceOf(TenantContextError);
  });

  it('increments atomically within the tenant only, and an upsert lands in the tenant of the context', async () => {
    expect(await inB(() => things.findOneAndUpdate({ _id: toBinary(A1) }, { $inc: { count: 1 } }))).toBeNull();
    expect((await model.findById(toBinary(A1)).lean<ThingDoc>())?.count).toBe(1);
    expect(await inA(() => things.findOneAndUpdate({ _id: toBinary(A1) }, { $inc: { count: 1 } }))).toMatchObject({ name: 'one', count: 2 });
    const upserted = '00000000-0000-7000-8000-0000000000b8';
    expect(await inB(() => things.findOneAndUpdate({ _id: toBinary(upserted) }, { $inc: { count: 1 }, $setOnInsert: { name: 'new' } }, { upsert: true }))).toMatchObject({ name: 'new', count: 1 });
    expect(fromBinary((await model.findById(toBinary(upserted)).lean<ThingDoc>())?.tenantId as Binary)).toBe(OTHER_TENANT_ID);
  });

  it('can increment outside the transaction of the unit of work it is called in: a rollback keeps the increment', async () => {
    await expect(
      db.connection.transaction(() =>
        inA(async () => {
          await things.findOneAndUpdate({ _id: toBinary(A1) }, { $inc: { count: 1 } }, { outsideTransaction: true });
          throw new Error('rolled back');
        }),
      ),
    ).rejects.toThrow('rolled back');
    expect((await model.findById(toBinary(A1)).lean<ThingDoc>())?.count).toBe(2);
  });

  it('keeps proving the owner of a document read with a projection', async () => {
    const found = await inA(() => things.findOne({ _id: toBinary(A1) }, { projection: { name: 1 } }));
    expect(found?.name).toBe('one');
    expect(found?.count).toBeUndefined();
    expect(ids(await inA(() => things.find({}, { projection: { _id: 1 } })))).toEqual([A1, A2]); // the ids alone are an inclusion too
    const page = await inA(() => things.driver.find({}, { projection: { count: 1 } }));
    expect(page.map((doc) => doc.count).sort()).toEqual([1, 2]);
  });

  it('reads whole documents with an empty projection, which still carry the tenant that is proved', async () => {
    expect(await inA(() => things.findOne({ _id: toBinary(A1) }, { projection: {} }))).toMatchObject({ name: 'one', count: 1 });
    expect((await inA(() => things.find({}, { projection: {} }))).map((doc) => doc.name).sort()).toEqual(['one', 'two']);
    expect(await inA(() => things.driver.findOne({ _id: toBinary(A2) }, { projection: {} }))).toMatchObject({ name: 'two', count: 2 });
    expect((await inA(() => things.driver.find({}, { projection: {} }))).map((doc) => doc.count).sort()).toEqual([1, 2]);
  });

  it('never updates a document of another tenant, and an upsert lands in the tenant of the context', async () => {
    expect((await inB(() => things.updateOne({ _id: toBinary(A1) }, { $set: { count: 9 } }))).matchedCount).toBe(0);
    expect((await model.findById(toBinary(A1)).lean<ThingDoc>())?.count).toBe(1);
    // An upsert in B of an id that A holds matches nothing in B and its insert collides on `_id`: it never takes A's document over.
    await expect(inB(() => things.updateOne({ _id: toBinary(A2) }, { $set: { name: 'b', count: 0 } }, { upsert: true }))).rejects.toMatchObject({ code: 11000 });
    expect((await model.findById(toBinary(A2)).lean<ThingDoc>())?.name).toBe('two');
    const upserted = '00000000-0000-7000-8000-0000000000b9';
    await inB(() => things.updateOne({ _id: toBinary(upserted) }, { $set: { name: 'new', count: 0 } }, { upsert: true }));
    expect(fromBinary((await model.findById(toBinary(upserted)).lean<ThingDoc>())?.tenantId as Binary)).toBe(OTHER_TENANT_ID);
    expect((await inA(() => things.updateOne({ _id: toBinary(A1) }, { $inc: { count: 1 } }))).matchedCount).toBe(1);
  });

  it('fails closed: without a tenant in context every operation throws before reaching the store', async () => {
    const attempts: Array<() => Promise<unknown>> = [
      () => things.findOne({}),
      () => things.find({}),
      () => things.countDocuments({}),
      () => things.updateOne({ _id: toBinary(A1) }, { $set: { count: 5 } }),
      () => things.create([{ _id: toBinary('00000000-0000-7000-8000-0000000000c1'), name: 'x', count: 0 }]),
      () => things.driver.find({}),
      () => things.driver.findOne({}),
      () => things.driver.countDocuments({}),
      () => things.driver.each({}, {}, () => undefined),
      () => things.findOneAndUpdate({ _id: toBinary(A1) }, { $inc: { count: 1 } }, { upsert: true }),
    ];
    for (const attempt of attempts) await expect(attempt()).rejects.toThrow(TenantContextError);
    expect(await model.countDocuments()).toBe(3);
    expect((await model.findById(toBinary(A1)).lean<ThingDoc>())?.count).toBe(1);
  });

  it('refuses a filter, an update, a projection or a document that names the tenant itself: only the context decides it', async () => {
    const tenant = toBinary(OTHER_TENANT_ID);
    await expect(inA(() => things.find({ tenantId: tenant }))).rejects.toThrow(TenantIsolationError);
    await expect(inA(() => things.driver.find({ $or: [{ tenantId: tenant }] }))).rejects.toThrow(TenantIsolationError);
    await expect(inA(() => things.updateOne({ _id: toBinary(A1) }, { $set: { tenantId: tenant } }))).rejects.toThrow(TenantIsolationError);
    await expect(inA(() => things.findOneAndUpdate({ _id: toBinary(A1) }, { $setOnInsert: { tenantId: tenant } }, { upsert: true }))).rejects.toThrow(TenantIsolationError);
    await expect(inA(() => things.driver.countDocuments({ tenantId: tenant }))).rejects.toThrow(TenantIsolationError);
    await expect(inA(() => things.findOne({}, { projection: { tenantId: 0 } }))).rejects.toThrow(TenantIsolationError);
    await expect(inA(() => things.create([{ _id: toBinary('00000000-0000-7000-8000-0000000000c2'), name: 'x', count: 0, tenantId: tenant } as never]))).rejects.toThrow(TenantIsolationError);
    expect(await model.countDocuments({ tenantId: tenant })).toBe(1);
  });

  // ADR-0161 §9: an aggregation over one tenant: the chokepoint adds the tenant as the first `$match`, so no stage of the caller sees another tenant's documents.
  it('aggregates only the documents of the tenant of the context, the tenant being the first $match', async () => {
    const sorted = await inA(() => things.driver.aggregate({ count: { $gte: 1 } }, [{ $sort: { count: -1 } }, { $project: { count: 1 } }]));
    expect(sorted.map((doc) => fromBinary(doc._id))).toEqual([A2, A1]);
    expect((await inB(() => things.driver.aggregate({}, [{ $group: { _id: null, total: { $sum: '$count' } } }]))) as unknown[]).toEqual([{ _id: null, total: 1 }]);
    expect(await inA(() => things.driver.aggregate({}, [{ $group: { _id: null, total: { $sum: '$count' } } }]))).toEqual([{ _id: null, total: 3 }]);
  });

  it('sorts an aggregation, and a find, by a collation when one is given', async () => {
    await inA(() => things.create([{ _id: toBinary('00000000-0000-7000-8000-0000000000a3'), name: 'Álamo', count: 3 }, { _id: toBinary('00000000-0000-7000-8000-0000000000a4'), name: 'beta', count: 4 }]));
    const collation = { locale: 'es', strength: 1 } as const;
    const byName = (docs: ThingDoc[]) => docs.map((doc) => doc.name);
    expect(byName(await inA(() => things.driver.aggregate({}, [{ $sort: { name: 1 } }], { collation })))).toEqual(['Álamo', 'beta', 'one', 'two']);
    expect(byName(await inA(() => things.driver.aggregate({}, [{ $sort: { name: 1 } }])))).toEqual(['beta', 'one', 'two', 'Álamo']); // binary order, as without a collation
    expect(byName(await inA(() => things.driver.find({}, { sort: { name: 1 }, collation })))).toEqual(['Álamo', 'beta', 'one', 'two']);
    expect(byName(await inA(() => things.driver.aggregate({}, [{ $sort: { name: 1 } }], { collation, allowDiskUse: true })))).toEqual(['Álamo', 'beta', 'one', 'two']);
  });

  it('refuses a stage that reads another collection, a nested one included, and a stage that names the tenant', async () => {
    const lookup = { $lookup: { from: 'things', localField: 'name', foreignField: 'name', as: 'other' } };
    for (const stage of [lookup, { $unionWith: 'things' }, { $graphLookup: { from: 'things', startWith: '$name', connectFromField: 'name', connectToField: 'name', as: 'x' } }, { $out: 'copy' }, { $merge: { into: 'copy' } }, { $facet: { all: [lookup] } }]) {
      await expect(inA(() => things.driver.aggregate({}, [stage]))).rejects.toThrow(TenantIsolationError);
    }
    await expect(inA(() => things.driver.aggregate({ tenantId: toBinary(OTHER_TENANT_ID) }, []))).rejects.toThrow(TenantIsolationError);
    await expect(inA(() => things.driver.aggregate({}, [{ $match: { tenantId: toBinary(OTHER_TENANT_ID) } }]))).rejects.toThrow(TenantIsolationError);
    await expect(inA(() => things.driver.aggregate({}, [{ $match: { $or: [{ tenantId: toBinary(OTHER_TENANT_ID) }] } }]))).rejects.toThrow(TenantIsolationError);
    expect(await model.countDocuments({})).toBe(3); // nothing was written: neither $out nor $merge ran
  });

  // ADR-0082 §4: a `$text` read ranks by `{ $meta: 'textScore' }`, which is neither an inclusion nor an exclusion, so it sits next to either kind.
  it('ranks a text search by its score, next to an exclusion or an inclusion projection, still proving the owner', async () => {
    const score = { $meta: 'textScore' } as const;
    const text = { $text: { $search: 'one' } };
    const excluded = await inA(() => things.find(text, { projection: { count: 0, score }, sort: { score } }));
    expect(excluded.map((doc) => [fromBinary(doc._id), doc.name, doc.count])).toEqual([[A1, 'one', undefined]]);
    expect((excluded[0] as unknown as { score: number }).score).toBeGreaterThan(0);
    const driverExcluded = await inB(() => things.driver.find(text, { projection: { count: 0, score }, sort: { score }, limit: 5 }));
    expect(ids(driverExcluded)).toEqual([B1]);
    const included = await inA(() => things.driver.find(text, { projection: { _id: 1, score }, sort: { score } }));
    expect(included.map((doc) => [fromBinary(doc._id), doc.name])).toEqual([[A1, undefined]]);
    expect(await inA(() => things.findOne(text, { projection: { score }, sort: { score } }))).toMatchObject({ name: 'one', count: 1 });
  });

  it('fails with SearchUnavailableError where the store has no search (a MongoDB without Atlas Search)', async () => {
    const search = inA(() => things.searchIds({ index: 'things_search', should: [{ kind: 'text', path: ['name'], query: 'one' }], productIds: [A1], limit: 10 }));
    await expect(search).rejects.toBeInstanceOf(SearchUnavailableError);
  });
});
