import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { CUSTOM_FIELD_UNIFICATIONS_BY_TARGET_INDEX, CUSTOM_FIELD_UNIFICATIONS_RUNNING_BY_FIELD_INDEX, CUSTOM_FIELD_UNIFICATIONS_COLLECTION, CustomFieldUnificationSchema } from '../../../../../products/infrastructure/persistence/custom-field-unification.schema.js';
import { CUSTOM_FIELD_MERGES_COLLECTION } from '../../../../../ticketing/infrastructure/persistence/custom-field-merge.schema.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { customFieldUnifications } from '../2026-11-24-001-custom-field-unifications.js';

/** ADR-0120 §5 «Unificar»: the unifications get their collection and indexes on every location of the organizations' data; nothing stored is rewritten. */
describe('migration 2026-11-24-001-custom-field-unifications', () => {
  let database: TestDatabase;
  let db: MigrationDb;
  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
  });
  afterAll(async () => {
    await database.close();
  });
  beforeEach(async () => {
    await db.collection(CUSTOM_FIELD_UNIFICATIONS_COLLECTION).drop().catch(() => undefined);
    await db.collection(CUSTOM_FIELD_MERGES_COLLECTION).drop().catch(() => undefined);
  });

  const indexesOf = async () => (await db.collection(CUSTOM_FIELD_UNIFICATIONS_COLLECTION).indexes()).map((i) => [i.name, i.key]);
  const optionsOf = async () => (await db.collection(CUSTOM_FIELD_UNIFICATIONS_COLLECTION).indexes()).slice(1).map((i) => [i.name, i.unique ?? false, i.partialFilterExpression ?? null]);

  it('is in the registry of this build, for the organizations', () => {
    expect(MIGRATIONS).toContain(customFieldUnifications);
    expect(customFieldUnifications.target).toBe('organization');
  });

  it('creates the collection the schema names with the indexes the schema declares, and runs again as a no-op', async () => {
    await customFieldUnifications.up(db, { tenantIds: [] });
    await customFieldUnifications.up(db, { tenantIds: [] });
    expect(await indexesOf()).toEqual([
      ['_id_', { _id: 1 }],
      ['custom_field_unifications_by_target', CUSTOM_FIELD_UNIFICATIONS_BY_TARGET_INDEX],
      ['custom_field_unifications_running_by_field', CUSTOM_FIELD_UNIFICATIONS_RUNNING_BY_FIELD_INDEX],
    ]);
    expect(CustomFieldUnificationSchema.indexes().map(([key, options]) => [options['name'], key])).toEqual((await indexesOf()).slice(1));
    expect(await optionsOf()).toEqual([
      ['custom_field_unifications_by_target', false, null],
      ['custom_field_unifications_running_by_field', true, { status: 'RUNNING' }],
    ]);
    expect(CustomFieldUnificationSchema.indexes().map(([, options]) => [options['name'], options['unique'] ?? false, options['partialFilterExpression'] ?? null])).toEqual(await optionsOf());
  });

  it('refuses a second running unification of the same field, but not a completed one next to a running one', async () => {
    await customFieldUnifications.up(db, { tenantIds: [] });
    const unifications = db.collection(CUSTOM_FIELD_UNIFICATIONS_COLLECTION);
    const of = (id: string, status: string) => ({ _id: id as never, tenantId: 't', localFieldId: 'f', status });
    await unifications.insertMany([of('u-1', 'COMPLETED'), of('u-2', 'RUNNING')]);
    await expect(unifications.insertOne(of('u-3', 'RUNNING'))).rejects.toMatchObject({ code: 11000 });
  });

  it('creates the collection of the merges the ticket store maps, with its _id index only', async () => {
    await customFieldUnifications.up(db, { tenantIds: [] });
    await customFieldUnifications.up(db, { tenantIds: [] });
    expect((await db.collection(CUSTOM_FIELD_MERGES_COLLECTION).indexes()).map((i) => i.name)).toEqual(['_id_']);
  });

  it('leaves a unification already stored as it was', async () => {
    await db.collection(CUSTOM_FIELD_UNIFICATIONS_COLLECTION).insertOne({ _id: 'u-1' as never, version: 2, status: 'RUNNING' });
    await customFieldUnifications.up(db, { tenantIds: [] });
    expect(await db.collection(CUSTOM_FIELD_UNIFICATIONS_COLLECTION).find().toArray()).toEqual([{ _id: 'u-1', version: 2, status: 'RUNNING' }]);
  });
});
