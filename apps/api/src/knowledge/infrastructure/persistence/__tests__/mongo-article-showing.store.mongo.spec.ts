import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { ArticleShowingSchema } from '../article-showing.schema.js';
import type { ArticleShowingDoc } from '../article-showing.schema.js';
import { MongoArticleShowingStore } from '../mongo-article-showing.store.js';
import { articleShowingStoreContract } from './article-showing.store.contract.js';

describe('the Mongo store of how many times the articles were shown', () => {
  let db: TestDatabase;
  let docs: Model<ArticleShowingDoc>;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<ArticleShowingDoc>('ArticleShowing', ArticleShowingSchema);
    await docs.init();
  });
  afterAll(async () => {
    await db.close();
  });

  articleShowingStoreContract(() => Promise.resolve({ showings: new MongoArticleShowingStore(scoped(docs)), reset: async () => void (await docs.deleteMany({})) }));

  it('forgets a count when it forgets the readings of its hour, so the two are never compared without each other', async () => {
    expect(await docs.collection.indexes()).toContainEqual(expect.objectContaining({ key: { hour: 1 }, expireAfterSeconds: 365 * 24 * 60 * 60 }));
  });
});
