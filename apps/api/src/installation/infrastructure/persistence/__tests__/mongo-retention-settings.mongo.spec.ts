import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { MongoRetentionSettings, RETENTION_SETTINGS_COLLECTION, RetentionSettingSchema } from '../mongo-retention-settings.js';
import type { RetentionSettingDoc } from '../mongo-retention-settings.js';

const ADMIN = '00000000-0000-7000-8000-00000000ad01';
const OTHER = '00000000-0000-7000-8000-00000000ad02';
const FIRST = new Date('2026-10-20T10:00:00.000Z');
const LATER = new Date('2026-10-20T11:00:00.000Z');

/** ADR-0072 §5: `retention_settings`, one document per organization, on a real replica set. */
describe('MongoRetentionSettings', () => {
  let db: TestDatabase;
  let model: Model<RetentionSettingDoc>;
  let store: MongoRetentionSettings;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<RetentionSettingDoc>('RetentionSetting', RetentionSettingSchema);
    await model.init();
    store = new MongoRetentionSettings(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await model.deleteMany({});
  });

  it('has nothing for an organization that never saved it', async () => {
    expect(await inTenant(TEST_TENANT_ID, () => store.attachmentRetention())).toBeUndefined();
  });

  it('keeps the last values, their instant and their author in one document of its own collection', async () => {
    await inTenant(TEST_TENANT_ID, async () => {
      await store.configureAttachmentRetention({ days: 90, startsFrom: 'TICKET_RESOLVED', configuredAt: FIRST, configuredBy: ADMIN });
      await store.configureAttachmentRetention({ days: 30, startsFrom: 'UPLOADED', configuredAt: LATER, configuredBy: OTHER });
      expect(await store.attachmentRetention()).toEqual({ days: 30, startsFrom: 'UPLOADED', configuredAt: LATER, configuredBy: OTHER });
    });
    expect(model.collection.collectionName).toBe(RETENTION_SETTINGS_COLLECTION);
    expect(await model.countDocuments()).toBe(1);
    expect(await model.findOne({}).lean()).toMatchObject({ attachmentRetentionDays: 30, attachmentRetentionStartsFrom: 'UPLOADED' });
  });

  it('keeps each organization apart', async () => {
    await inTenant(TEST_TENANT_ID, () => store.configureAttachmentRetention({ days: 30, startsFrom: 'UPLOADED', configuredAt: FIRST, configuredBy: ADMIN }));

    expect(await inTenant(OTHER_TENANT_ID, () => store.attachmentRetention())).toBeUndefined();
  });

  it('takes two saves at the same time as one document', async () => {
    await inTenant(TEST_TENANT_ID, () =>
      Promise.all([
        store.configureAttachmentRetention({ days: 30, startsFrom: 'UPLOADED', configuredAt: FIRST, configuredBy: ADMIN }),
        store.configureAttachmentRetention({ days: 60, startsFrom: 'UPLOADED', configuredAt: LATER, configuredBy: OTHER }),
      ]),
    );

    expect(await model.countDocuments()).toBe(1);
  });
});
