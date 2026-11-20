import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { TICKET_CUSTOM_FIELD_VALUES_INDEX_KEY, TICKET_CUSTOM_FIELD_VALUES_INDEX_NAME } from '../../../../../ticketing/infrastructure/persistence/ticket.schema.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { ticketCustomFieldValuesIndex } from '../2026-11-20-001-ticket-custom-field-values-index.js';

/** ADR-0118 §10, §14: the inbox filter by custom field value gets its multikey index on every location of the organizations' data, the tickets already stored included. */
describe('migration 2026-11-20-001-ticket-custom-field-values-index', () => {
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
    await db.collection('tickets').drop().catch(() => undefined);
  });

  const indexOf = async () => (await db.collection('tickets').indexes()).find((index) => index.name === TICKET_CUSTOM_FIELD_VALUES_INDEX_NAME);

  it('is in the registry of this build, for the organizations', () => {
    expect(MIGRATIONS).toContain(ticketCustomFieldValuesIndex);
    expect(ticketCustomFieldValuesIndex.target).toBe('organization');
  });

  it('builds the index the schema declares over the tickets already stored, a MULTI_SELECT list among them, and runs again as a no-op', async () => {
    await db.collection('tickets').insertMany([
      { _id: 't1' as never, tenantId: 'tenant-a', customFields: [{ fieldId: 'f1', key: 'platform', value: 'ios' }, { fieldId: 'f2', key: 'modules', value: ['billing', 'stock'] }] },
      { _id: 't2' as never, tenantId: 'tenant-a' },
    ]);
    await ticketCustomFieldValuesIndex.up(db, { tenantIds: [] });
    await ticketCustomFieldValuesIndex.up(db, { tenantIds: [] });

    expect((await indexOf())?.key).toEqual(TICKET_CUSTOM_FIELD_VALUES_INDEX_KEY);
    const found = await db
      .collection('tickets')
      .find({ tenantId: 'tenant-a', customFields: { $elemMatch: { fieldId: 'f2', value: { $in: ['stock'] } } } }, { hint: TICKET_CUSTOM_FIELD_VALUES_INDEX_NAME })
      .toArray();
    expect(found.map((doc) => doc._id)).toEqual(['t1']);
  });

  it('creates the collection when the location has no tickets yet', async () => {
    await ticketCustomFieldValuesIndex.up(db, { tenantIds: [] });
    expect(await indexOf()).toBeDefined();
  });
});
