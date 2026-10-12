import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { InstallationSettingSchema, MongoFirstStepsDismissal } from '../mongo-first-steps-dismissal.js';
import type { InstallationSettingDoc } from '../mongo-first-steps-dismissal.js';

const ADMIN = '00000000-0000-7000-8000-00000000ad01';
const OTHER = '00000000-0000-7000-8000-00000000ad02';
const FIRST = new Date('2026-10-12T10:00:00.000Z');
const LATER = new Date('2026-10-12T11:00:00.000Z');

/** SP-13d: the dismissal of the first steps, one per organization, on a real replica set. */
describe('MongoFirstStepsDismissal', () => {
  let db: TestDatabase;
  let model: Model<InstallationSettingDoc>;
  let store: MongoFirstStepsDismissal;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<InstallationSettingDoc>('InstallationSetting', InstallationSettingSchema);
    await model.init();
    store = new MongoFirstStepsDismissal(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await model.deleteMany({});
  });

  it('is not dismissed until it is, and keeps the first dismissal', async () => {
    await inTenant(TEST_TENANT_ID, async () => {
      expect(await store.dismissedAt()).toBeUndefined();
      await store.dismiss(FIRST, ADMIN);
      await store.dismiss(LATER, OTHER);
      expect(await store.dismissedAt()).toEqual(FIRST);
    });
    expect(await model.countDocuments()).toBe(1);
  });

  it('keeps each organization apart', async () => {
    await inTenant(TEST_TENANT_ID, () => store.dismiss(FIRST, ADMIN));

    expect(await inTenant(OTHER_TENANT_ID, () => store.dismissedAt())).toBeUndefined();
  });

  it('takes two dismissals at the same time as one', async () => {
    await inTenant(TEST_TENANT_ID, () => Promise.all([store.dismiss(FIRST, ADMIN), store.dismiss(LATER, OTHER), store.dismiss(LATER, ADMIN)]));

    expect(await model.countDocuments()).toBe(1);
  });
});
