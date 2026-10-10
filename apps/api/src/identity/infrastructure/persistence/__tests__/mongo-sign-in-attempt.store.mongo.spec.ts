import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { MongoSignInAttemptStore } from '../mongo-sign-in-attempt.store.js';
import { SignInAttemptSchema } from '../sign-in-attempt.schema.js';
import type { SignInAttemptDoc } from '../sign-in-attempt.schema.js';
import { signInAttemptStoreContract } from './sign-in-attempt.store.contract.js';

describe('MongoSignInAttemptStore', () => {
  let db: TestDatabase;
  let model: Model<SignInAttemptDoc>;
  let store: MongoSignInAttemptStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<SignInAttemptDoc>('SignInAttempt', SignInAttemptSchema);
    await model.init();
    store = new MongoSignInAttemptStore(model);
  });
  afterAll(async () => {
    await db.close();
  });

  signInAttemptStoreContract(() => Promise.resolve({ store, reset: async () => void (await model.deleteMany({})) }));

  it('lets the database drop an attempt by TTL once it expired', async () => {
    const indexes = await model.collection.indexes();
    expect(indexes.some((index) => index.key['expiresAt'] === 1 && index.expireAfterSeconds === 0)).toBe(true);
  });
});
