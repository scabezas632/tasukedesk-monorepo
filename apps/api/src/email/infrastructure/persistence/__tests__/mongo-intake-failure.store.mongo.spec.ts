import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { EmailIntakeFailureSchema, MongoIntakeFailureStore } from '../mongo-intake-failure.store.js';
import type { EmailIntakeFailureDoc } from '../mongo-intake-failure.store.js';

const NOW = new Date('2026-10-12T10:00:00.000Z');

/** The failed intake attempts of a message (review round 2), on a real replica set: counted per message and organization, forgotten by a TTL index. */
describe('MongoIntakeFailureStore', () => {
  let db: TestDatabase;
  let model: Model<EmailIntakeFailureDoc>;
  let store: MongoIntakeFailureStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<EmailIntakeFailureDoc>('EmailIntakeFailure', EmailIntakeFailureSchema);
    await model.init();
    store = new MongoIntakeFailureStore(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });

  it('counts the failures of one message, apart from any other message and organization', async () => {
    const later = new Date(NOW.getTime() + 60_000);
    expect(await store.recordFailure('m1', 'g1', NOW)).toEqual({ attempts: 1, since: NOW });
    expect(await store.recordFailure('m1', 'g1', later)).toEqual({ attempts: 2, since: NOW }); // since the first failure
    expect((await store.recordFailure('m1', 'g2', NOW)).attempts).toBe(1);
    expect((await inTenant(OTHER_TENANT_ID, () => store.recordFailure('m1', 'g1', NOW))).attempts).toBe(1);
  });

  it('counts every one of concurrent first failures of a message (the upsert race)', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => store.recordFailure('m2', 'g9', NOW)));
    expect(results.map((result) => result.attempts).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('fills the first-failure instant of a record written without one, so its attempts can still span the quarantine window', async () => {
    await model.collection.insertOne({ tenantId: toBinary(TEST_TENANT_ID), mailboxId: 'm3', providerMessageId: 'g3', attempts: 4, expiresAt: new Date(NOW.getTime() + 60_000) });
    expect(await store.recordFailure('m3', 'g3', NOW)).toEqual({ attempts: 5, since: NOW });
    const later = new Date(NOW.getTime() + 20 * 60_000);
    expect(await store.recordFailure('m3', 'g3', later)).toEqual({ attempts: 6, since: NOW }); // not `later`: the window can be met
  });

  it('forgets them a week after the last one', async () => {
    const indexes = await model.collection.indexes();
    expect(indexes.find((index) => index.key['expiresAt'] === 1)).toMatchObject({ expireAfterSeconds: 0 });
    const [doc] = await model.find({ mailboxId: 'm1', providerMessageId: 'g2' }).lean();
    expect(doc?.expiresAt).toEqual(new Date(NOW.getTime() + 7 * 24 * 60 * 60 * 1000));
  });
});
