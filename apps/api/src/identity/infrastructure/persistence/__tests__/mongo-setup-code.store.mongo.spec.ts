import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { MongoSetupCodeStore } from '../mongo-setup-code.store.js';
import { SetupCodeSchema } from '../setup-code.schema.js';
import type { SetupCodeDoc } from '../setup-code.schema.js';
import { setupCodeStoreContract } from './setup-code.store.contract.js';

describe('MongoSetupCodeStore', () => {
  let db: TestDatabase;
  let model: Model<SetupCodeDoc>;
  let store: MongoSetupCodeStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<SetupCodeDoc>('SetupCode', SetupCodeSchema);
    await model.init();
    store = new MongoSetupCodeStore(model);
  });
  afterAll(async () => {
    await db.close();
  });

  setupCodeStoreContract(() => Promise.resolve({ store, reset: async () => void (await model.deleteMany({})) }));

  it('keeps the digest only, and lets the database drop an expired code by TTL', async () => {
    await model.deleteMany({});
    const expiresAt = new Date(Date.now() + 86_400_000);
    await store.add({ hash: 'f'.repeat(64), tenantId: TEST_TENANT_ID, createdAt: new Date(), expiresAt });
    expect(await model.find().lean()).toEqual([expect.objectContaining({ _id: 'f'.repeat(64), expiresAt })]);
    const indexes = await model.collection.indexes();
    expect(indexes.some((index) => index.key['expiresAt'] === 1 && index.expireAfterSeconds === 0)).toBe(true);
  });
});
