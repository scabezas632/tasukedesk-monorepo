import { randomUUID } from 'node:crypto';
import { Schema } from 'mongoose';
import type { Connection } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { INVALID_TENANT_DATABASE_NAMES } from '../../../../../test/support/tenant-database-names.js';
import { Err, Ok } from '../../../kernel/result.js';
import type { Result } from '../../../kernel/result.js';
import { TenantId } from '../../../kernel/tenant-id.js';
import { TenantContext, TenantContextError } from '../../tenancy/tenant-context.js';
import { MongoTransactionRunner } from '../mongo-transaction-runner.js';
import { TenantIsolationError, TenantScopedCollection } from '../tenant-scoped-collection.js';
import { TenantLocationError, TenantModels } from '../tenant-models.js';
import type { DataLocation, TenantLocationDirectory } from '../tenant-models.js';
import { toBinary } from '../uuid-binary.js';
import type { Binary } from '../uuid-binary.js';

interface ThingDoc {
  _id: Binary;
  tenantId: Binary;
  name: string;
}

const ThingSchema = new Schema<ThingDoc>(
  { _id: { type: Schema.Types.UUID, required: true }, tenantId: { type: Schema.Types.UUID, required: true }, name: { type: String, required: true } },
  { collection: 'things', versionKey: false },
);
ThingSchema.index({ tenantId: 1, name: 1 }, { unique: true });

const THIRD_TENANT_ID = TenantId('00000000-0000-7000-a000-0000000000c3');
const UNKNOWN_TENANT_ID = TenantId('00000000-0000-7000-a000-0000000000c9');

/** The directory's answers, set by each test: where every tenant lives. */
class FakeLocations implements TenantLocationDirectory {
  readonly where = new Map<TenantId, DataLocation>();
  asked = 0;

  locationOfTenant(tenantId: TenantId): Promise<DataLocation | undefined> {
    this.asked += 1;
    return Promise.resolve(this.where.get(tenantId));
  }

  databaseLocations(): Promise<DataLocation[]> {
    const names = new Set([...this.where.values()].flatMap((location) => (location.kind === 'DATABASE' ? [location.database] : [])));
    return Promise.resolve([...names].map((database) => ({ kind: 'DATABASE', database })));
  }
}

describe('TenantModels: the models of the location of the tenant in context (ADR-0030 §2)', () => {
  let db: TestDatabase;
  let own: string;
  let locations: FakeLocations;
  let runner: MongoTransactionRunner;
  const tenants = new TenantContext();
  const make = (): TenantModels => new TenantModels(db.connection, db.directory, tenants, locations, runner);
  const ownDb = (): Connection => db.connection.useDb(own, { useCache: true });
  const thing = (name: string): ThingDoc => ({ _id: toBinary(randomUUID()), tenantId: toBinary(TEST_TENANT_ID), name });

  beforeAll(async () => {
    db = await openTestDatabase();
    own = `${db.dbName}_own`;
    runner = new MongoTransactionRunner(db.connection);
  });
  afterAll(async () => {
    await ownDb().dropDatabase();
    await db.close();
  });
  beforeEach(async () => {
    locations = new FakeLocations();
    locations.where.set(TEST_TENANT_ID, { kind: 'SHARED' });
    locations.where.set(OTHER_TENANT_ID, { kind: 'DATABASE', database: own });
    await Promise.all([db.connection.collection('things').deleteMany({}), ownDb().collection('things').deleteMany({})]);
  });

  it('registers the model on the shared connection, where the boot creates its indexes', () => {
    make().model<ThingDoc>('Thing', ThingSchema);
    expect(db.connection.models['Thing']).toBeDefined();
  });

  it('writes the documents of a shared tenant in the shared database, and those of a tenant with a database of its own in that database', async () => {
    const models = make();
    const things = models.model<ThingDoc>('Thing', ThingSchema);
    await tenants.run(TEST_TENANT_ID, async () => {
      await models.ready();
      await things.create([{ ...thing('shared one') }]);
    });
    await tenants.run(OTHER_TENANT_ID, async () => {
      await models.ready();
      await things.create([{ ...thing('own one'), tenantId: toBinary(OTHER_TENANT_ID) }]);
      expect(things.collection.collectionName).toBe('things');
      expect(things.db.name).toBe(own);
    });
    const names = async (connection: Connection): Promise<unknown[]> => (await connection.collection('things').find().toArray()).map((doc) => doc['name'] as unknown);
    expect(await names(db.connection)).toEqual(['shared one']);
    expect(await names(ownDb())).toEqual(['own one']);
  });

  it('serves the tenant chokepoint unchanged: it gets ready by itself and reads only its location', async () => {
    const models = make();
    const things = new TenantScopedCollection(models.model<ThingDoc>('Thing', ThingSchema), tenants);
    await tenants.run(OTHER_TENANT_ID, () => things.create([{ _id: toBinary(randomUUID()), name: 'own one' }]));
    await tenants.run(TEST_TENANT_ID, () => things.create([{ _id: toBinary(randomUUID()), name: 'shared one' }]));
    expect((await tenants.run(OTHER_TENANT_ID, () => things.find({}))).map((doc) => doc.name)).toEqual(['own one']);
    expect((await tenants.run(OTHER_TENANT_ID, () => things.driver.find({}))).map((doc) => doc.name)).toEqual(['own one']);
    expect(await ownDb().collection('things').countDocuments({ tenantId: toBinary(TEST_TENANT_ID) })).toBe(0);
  });

  it('creates the collections and indexes of a database of its own when it is first used', async () => {
    const fresh = `${db.dbName}_fresh`;
    locations.where.set(THIRD_TENANT_ID, { kind: 'DATABASE', database: fresh });
    const models = make();
    models.model<ThingDoc>('Thing', ThingSchema);
    try {
      await tenants.run(THIRD_TENANT_ID, () => models.ready());
      const indexes = await db.connection.useDb(fresh, { useCache: true }).collection('things').indexes();
      expect(indexes.map((index) => index.key)).toContainEqual({ tenantId: 1, name: 1 });
    } finally {
      await db.connection.useDb(fresh, { useCache: true }).dropDatabase();
    }
  });

  it('asks the directory once per tenant', async () => {
    const models = make();
    await tenants.run(OTHER_TENANT_ID, () => models.ready());
    await tenants.run(OTHER_TENANT_ID, () => models.ready());
    expect(locations.asked).toBe(1);
  });

  describe('fails closed', () => {
    it('without a tenant in context', async () => {
      const models = make();
      const things = models.model<ThingDoc>('Thing', ThingSchema);
      await expect(models.ready()).rejects.toThrow(TenantContextError);
      expect(() => things.collection).toThrow(TenantContextError);
    });

    it('for a tenant whose location was never loaded (no `ready`)', () => {
      const things = make().model<ThingDoc>('Thing', ThingSchema);
      expect(() => tenants.run(OTHER_TENANT_ID, () => things.collection)).toThrow(TenantLocationError);
    });

    it('for a tenant the directory does not know', async () => {
      await expect(tenants.run(UNKNOWN_TENANT_ID, () => make().ready())).rejects.toThrow(TenantLocationError);
    });

    it.each([
      ['the shared database', (): string => db.dbName],
      ['the directory database', (): string => db.directory.name],
      ['a name MongoDB cannot take', (): string => 'not/a database'],
    ])('for a database of its own that is %s', async (_, database) => {
      locations.where.set(THIRD_TENANT_ID, { kind: 'DATABASE', database: database() });
      await expect(tenants.run(THIRD_TENANT_ID, () => make().ready())).rejects.toThrow(TenantLocationError);
    });
  });

  describe('a unit of work', () => {
    const inUnitOfWork = (work: () => Promise<void>): Promise<Result<void, string>> =>
      runner.run(async (): Promise<Result<void, string>> => {
        await work();
        return Ok(undefined);
      });

    it('never spans two tenant locations: the second one is refused and nothing is written', async () => {
      const models = make();
      const things = models.model<ThingDoc>('Thing', ThingSchema);
      await tenants.run(TEST_TENANT_ID, () => models.ready());
      await tenants.run(OTHER_TENANT_ID, () => models.ready());
      const spanning = tenants.run(TEST_TENANT_ID, () =>
        inUnitOfWork(async () => {
          await things.create([thing('shared one')]);
          await tenants.run(OTHER_TENANT_ID, () => things.create([{ ...thing('own one'), tenantId: toBinary(OTHER_TENANT_ID) }]));
        }),
      );
      await expect(spanning).rejects.toThrow(TenantIsolationError);
      expect(await db.connection.collection('things').countDocuments()).toBe(0);
      expect(await ownDb().collection('things').countDocuments()).toBe(0);
    });

    it('spans tenants of ONE location, and the directory database joins it as before', async () => {
      locations.where.set(THIRD_TENANT_ID, { kind: 'DATABASE', database: own });
      const models = make();
      const things = models.model<ThingDoc>('Thing', ThingSchema);
      await tenants.run(OTHER_TENANT_ID, () => models.ready());
      await tenants.run(THIRD_TENANT_ID, () => models.ready());
      const entries = db.directory.model('LocationEntry', new Schema({ _id: String }, { collection: 'location_entries', versionKey: false }));
      const outcome = await tenants.run(OTHER_TENANT_ID, () =>
        inUnitOfWork(async () => {
          await things.create([{ ...thing('b one'), tenantId: toBinary(OTHER_TENANT_ID) }]);
          await tenants.run(THIRD_TENANT_ID, () => things.create([{ ...thing('c one'), tenantId: toBinary(THIRD_TENANT_ID) }]));
          await entries.create([{ _id: 'entry' }]);
        }),
      );
      expect(outcome.isOk()).toBe(true);
      expect(await ownDb().collection('things').countDocuments()).toBe(2);
      expect(await entries.countDocuments()).toBe(1);
    });

    it('rolls back the writes of its own location with it', async () => {
      const models = make();
      const things = models.model<ThingDoc>('Thing', ThingSchema);
      await tenants.run(OTHER_TENANT_ID, () => models.ready());
      await tenants.run(OTHER_TENANT_ID, () =>
        runner.run(async (): Promise<Result<void, string>> => {
          await things.create([{ ...thing('own one'), tenantId: toBinary(OTHER_TENANT_ID) }]);
          return Err('rolled back');
        }),
      );
      expect(await ownDb().collection('things').countDocuments()).toBe(0);
    });
  });

  it('lists every location for the work that serves all tenants: the shared one first, each database once', async () => {
    locations.where.set(THIRD_TENANT_ID, { kind: 'DATABASE', database: own });
    expect(await make().locations()).toEqual([{ kind: 'SHARED' }, { kind: 'DATABASE', database: own }]);
  });

  it('hands the model of one location to the work that runs in no tenant (the dispatcher)', async () => {
    const models = make();
    models.model<ThingDoc>('Thing', ThingSchema);
    expect((await models.modelAt<ThingDoc>({ kind: 'SHARED' }, 'Thing')).db.name).toBe(db.dbName);
    expect((await models.modelAt<ThingDoc>({ kind: 'DATABASE', database: own }, 'Thing')).db.name).toBe(own);
    await expect(models.modelAt({ kind: 'DATABASE', database: db.dbName }, 'Thing')).rejects.toThrow(TenantLocationError);
  });

  // The same rule as the `Tenant` aggregate (`isTenantDatabaseName`), held to the same cases: a name the aggregate refuses is never served either.
  it.each(INVALID_TENANT_DATABASE_NAMES)('refuses to serve a database name with %s, like the Tenant aggregate', async (_, database) => {
    const models = make();
    models.model<ThingDoc>('Thing', ThingSchema);
    await expect(models.modelAt({ kind: 'DATABASE', database }, 'Thing')).rejects.toThrow(TenantLocationError);
  });

  it('answers where a tenant lives, for the dispatcher to check that a row is in its tenant\'s location', async () => {
    const models = make();
    expect(await models.locationOf(OTHER_TENANT_ID)).toEqual({ kind: 'DATABASE', database: own });
    await expect(models.locationOf(UNKNOWN_TENANT_ID)).rejects.toThrow(TenantLocationError);
  });
});
