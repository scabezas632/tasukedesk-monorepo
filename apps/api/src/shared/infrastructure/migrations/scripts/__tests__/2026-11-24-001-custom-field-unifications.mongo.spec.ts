import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { CUSTOM_FIELD_UNIFICATIONS_BY_FIELD_INDEX, CUSTOM_FIELD_UNIFICATIONS_BY_TARGET_INDEX, CUSTOM_FIELD_UNIFICATIONS_COLLECTION, CustomFieldUnificationSchema } from '../../../../../products/infrastructure/persistence/custom-field-unification.schema.js';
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
  });

  const indexesOf = async () => (await db.collection(CUSTOM_FIELD_UNIFICATIONS_COLLECTION).indexes()).map((i) => [i.name, i.key]);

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
      ['custom_field_unifications_by_field', CUSTOM_FIELD_UNIFICATIONS_BY_FIELD_INDEX],
    ]);
    expect(CustomFieldUnificationSchema.indexes().map(([key, options]) => [options['name'], key])).toEqual((await indexesOf()).slice(1));
  });

  it('leaves a unification already stored as it was', async () => {
    await db.collection(CUSTOM_FIELD_UNIFICATIONS_COLLECTION).insertOne({ _id: 'u-1' as never, version: 2, status: 'RUNNING' });
    await customFieldUnifications.up(db, { tenantIds: [] });
    expect(await db.collection(CUSTOM_FIELD_UNIFICATIONS_COLLECTION).find().toArray()).toEqual([{ _id: 'u-1', version: 2, status: 'RUNNING' }]);
  });
});
