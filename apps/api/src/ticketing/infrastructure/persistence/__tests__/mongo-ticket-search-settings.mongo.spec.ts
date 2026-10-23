import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { MongoTicketSearchSettings } from '../mongo-ticket-search-settings.js';
import { TICKET_SEARCH_SETTINGS_COLLECTION, TicketSearchSettingSchema } from '../ticket-search-settings.schema.js';
import type { TicketSearchSettingDoc } from '../ticket-search-settings.schema.js';
import { ticketSearchSettingsContract } from './ticket-search-settings.contract.js';

const ADMIN = '00000000-0000-7000-8000-00000000ad01';
const OTHER = '00000000-0000-7000-8000-00000000ad02';
const FIRST = new Date('2026-10-23T10:00:00.000Z');
const LATER = new Date('2026-10-23T11:00:00.000Z');

/** ADR-0082 §2: `ticket_search_settings`, one document per organization, on a real replica set. */
describe('MongoTicketSearchSettings', () => {
  let db: TestDatabase;
  let model: Model<TicketSearchSettingDoc>;
  let store: MongoTicketSearchSettings;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<TicketSearchSettingDoc>('TicketSearchSetting', TicketSearchSettingSchema);
    await model.init();
    store = new MongoTicketSearchSettings(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await model.deleteMany({});
  });

  ticketSearchSettingsContract(
    () => Promise.resolve(store),
    (work) => inTenant(TEST_TENANT_ID, work),
  );

  it('keeps one document per organization in a collection of its own, unique by tenant', async () => {
    await inTenant(TEST_TENANT_ID, async () => {
      await store.chooseEngine('atlas', FIRST, ADMIN);
      await store.chooseEngine('text', LATER, OTHER);
    });

    expect(model.collection.collectionName).toBe(TICKET_SEARCH_SETTINGS_COLLECTION);
    expect(await model.countDocuments()).toBe(1);
    const indexes = await model.collection.indexes();
    expect(indexes.find((index) => index.unique === true)?.key).toEqual({ tenantId: 1 });
  });

  it('keeps each organization apart', async () => {
    await inTenant(TEST_TENANT_ID, () => store.chooseEngine('atlas', FIRST, ADMIN));

    expect(await inTenant(OTHER_TENANT_ID, () => store.engine())).toBeUndefined();
  });

  it('takes two choices at the same time as one document', async () => {
    await inTenant(TEST_TENANT_ID, () => Promise.all([store.chooseEngine('atlas', FIRST, ADMIN), store.chooseEngine('text', LATER, OTHER)]));

    expect(await model.countDocuments()).toBe(1);
  });
});
