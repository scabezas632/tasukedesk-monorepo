import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped } from '../../../../../test/support/tenant.js';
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
    expect(await store.recordFailure('m1', 'g1', NOW)).toBe(1);
    expect(await store.recordFailure('m1', 'g1', NOW)).toBe(2);
    expect(await store.recordFailure('m1', 'g2', NOW)).toBe(1);
    expect(await inTenant(OTHER_TENANT_ID, () => store.recordFailure('m1', 'g1', NOW))).toBe(1);
  });

  it('forgets them a week after the last one', async () => {
    const indexes = await model.collection.indexes();
    expect(indexes.find((index) => index.key['expiresAt'] === 1)).toMatchObject({ expireAfterSeconds: 0 });
    const [doc] = await model.find({ mailboxId: 'm1', providerMessageId: 'g2' }).lean();
    expect(doc?.expiresAt).toEqual(new Date(NOW.getTime() + 7 * 24 * 60 * 60 * 1000));
  });
});
