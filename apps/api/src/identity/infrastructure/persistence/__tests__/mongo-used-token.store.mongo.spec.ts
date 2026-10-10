import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { MongoUsedTokenStore } from '../mongo-used-token.store.js';
import { UsedTokenSchema } from '../used-token.schema.js';
import type { UsedTokenDoc } from '../used-token.schema.js';
import { usedTokenStoreContract } from './used-token.store.contract.js';

describe('MongoUsedTokenStore', () => {
  let db: TestDatabase;
  let model: Model<UsedTokenDoc>;
  let store: MongoUsedTokenStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<UsedTokenDoc>('UsedToken', UsedTokenSchema);
    await model.init(); // builds the unique and the TTL index: the race below is decided by the unique one
    store = new MongoUsedTokenStore(model);
  });
  afterAll(async () => {
    await db.close();
  });

  usedTokenStoreContract(() => Promise.resolve({ store, reset: async () => void (await model.deleteMany({})) }));

  it('stores a digest of the token and when it may be forgotten, never the jti, and lets the database drop it by TTL', async () => {
    await model.deleteMany({});
    const expiresAt = new Date(Date.now() + 90_000);
    await store.claim({ keySet: 'https://www.googleapis.com/oauth2/v3/certs', issuer: 'https://accounts.google.com', jti: 'a-jti-that-must-not-be-stored-as-is' }, expiresAt);
    const rows = await model.find().lean();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain('a-jti-that-must-not-be-stored-as-is');
    expect(rows[0]).toMatchObject({ issuer: 'https://accounts.google.com', expiresAt });
    const indexes = await model.collection.indexes();
    expect(indexes.some((index) => index.key['expiresAt'] === 1 && index.expireAfterSeconds === 0)).toBe(true);
  });

  it('rethrows what is not a duplicate: a store that cannot answer must not accept the token', async () => {
    const broken = new MongoUsedTokenStore({ create: () => Promise.reject(new Error('the primary is down')) } as unknown as Model<UsedTokenDoc>);
    await expect(broken.claim({ keySet: 'https://x.example.com/jwks', issuer: 'https://x.example.com', jti: 'x' }, new Date(Date.now() + 1000))).rejects.toThrow('the primary is down');
  });
});
