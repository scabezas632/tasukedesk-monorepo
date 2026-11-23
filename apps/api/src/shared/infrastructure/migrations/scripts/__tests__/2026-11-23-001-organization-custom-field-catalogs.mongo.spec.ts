import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { ORGANIZATION_CUSTOM_FIELD_CATALOGS_COLLECTION } from '../../../../../products/infrastructure/persistence/organization-custom-field-catalog.schema.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { organizationCustomFieldCatalogs } from '../2026-11-23-001-organization-custom-field-catalogs.js';

/** ADR-0120 §1, §5: the organization's custom field catalog gets its collection on every location of the organizations' data; nothing stored is rewritten. */
describe('migration 2026-11-23-001-organization-custom-field-catalogs', () => {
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
    await db.collection(ORGANIZATION_CUSTOM_FIELD_CATALOGS_COLLECTION).drop().catch(() => undefined);
  });

  const collectionNames = async (): Promise<string[]> => (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);

  it('is in the registry of this build, for the organizations', () => {
    expect(MIGRATIONS).toContain(organizationCustomFieldCatalogs);
    expect(organizationCustomFieldCatalogs.target).toBe('organization');
  });

  it('creates the collection the schema names, with only its _id index, and runs again as a no-op', async () => {
    await organizationCustomFieldCatalogs.up(db, { tenantIds: [] });
    await organizationCustomFieldCatalogs.up(db, { tenantIds: [] });
    expect(await collectionNames()).toContain(ORGANIZATION_CUSTOM_FIELD_CATALOGS_COLLECTION);
    expect((await db.collection(ORGANIZATION_CUSTOM_FIELD_CATALOGS_COLLECTION).indexes()).map((i) => i.name)).toEqual(['_id_']);
  });

  it('leaves a catalog already stored as it was', async () => {
    await db.collection(ORGANIZATION_CUSTOM_FIELD_CATALOGS_COLLECTION).insertOne({ _id: 'tenant-a' as never, version: 3, fields: [] });
    await organizationCustomFieldCatalogs.up(db, { tenantIds: [] });
    expect(await db.collection(ORGANIZATION_CUSTOM_FIELD_CATALOGS_COLLECTION).find().toArray()).toEqual([{ _id: 'tenant-a', version: 3, fields: [] }]);
  });
});
