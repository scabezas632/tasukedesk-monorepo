import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { ArticleReadingSchema } from '../article-reading.schema.js';
import type { ArticleReadingDoc } from '../article-reading.schema.js';
import { MongoArticleReadingStore } from '../mongo-article-reading.store.js';
import { articleReadingStoreContract } from './article-reading.store.contract.js';

describe('the Mongo store of what the customers read', () => {
  let db: TestDatabase;
  let docs: Model<ArticleReadingDoc>;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<ArticleReadingDoc>('ArticleReading', ArticleReadingSchema);
    await docs.init();
  });
  afterAll(async () => {
    await db.close();
  });

  articleReadingStoreContract(() => Promise.resolve({ readings: new MongoArticleReadingStore(scoped(docs)), reset: async () => void (await docs.deleteMany({})) }));

  it('forgets a reading after twelve months by itself', async () => {
    expect(await docs.collection.indexes()).toContainEqual(expect.objectContaining({ key: { readAt: 1 }, expireAfterSeconds: 365 * 24 * 60 * 60 }));
  });
});
