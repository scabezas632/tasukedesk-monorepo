import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { MongoPortalSessionStore } from '../mongo-portal-session.store.js';
import { PortalReturnSchema, PortalSessionSchema } from '../portal-session.schema.js';
import type { PortalReturnDoc, PortalSessionDoc } from '../portal-session.schema.js';
import { portalSessionStoreContract } from './portal-session.store.contract.js';

describe('the Mongo sessions of the portals', () => {
  let db: TestDatabase;
  let returns: Model<PortalReturnDoc>;
  let sessions: Model<PortalSessionDoc>;
  let store: MongoPortalSessionStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    returns = db.connection.model<PortalReturnDoc>('PortalReturn', PortalReturnSchema);
    sessions = db.connection.model<PortalSessionDoc>('PortalSession', PortalSessionSchema);
    await Promise.all([returns.init(), sessions.init()]);
    store = new MongoPortalSessionStore(scoped(returns), scoped(sessions));
  });
  afterAll(async () => {
    await db.close();
  });
  const make = async () => {
    await Promise.all([returns.deleteMany({}), sessions.deleteMany({})]);
    return store;
  };

  portalSessionStoreContract(make);

  it('forgets who the customer is as soon as the code is used, and remembers the token', async () => {
    await make();
    const now = new Date('2026-12-28T12:00:00.000Z');
    const until = (seconds: number) => new Date(now.getTime() + seconds * 1000);
    const customer = { externalUserId: 'user-1', email: 'ana@example.test', displayName: 'Ana Pérez', companyScope: false };
    await store.keepReturn({ codeHash: 'code-1', tokenKey: 'token-1', domain: 'academia.example.com', nonce: 'n', identity: 'p', customer, returnedAt: now, expiresAt: until(120), rememberedUntil: until(305) });
    await store.takeReturn('code-1', now);
    const [kept] = await returns.find().lean();
    expect(JSON.stringify(kept)).not.toMatch(/ana@|Ana|user-1/);
    expect(kept).toMatchObject({ _id: 'token-1', purgeAt: until(305) });
  });

  it('is cleaned by the database itself', async () => {
    const ttl = async (model: Model<never>) => (await model.collection.indexes()).filter(({ expireAfterSeconds }) => expireAfterSeconds === 0).map(({ key }) => key);
    expect([await ttl(returns as never), await ttl(sessions as never)]).toEqual([[{ purgeAt: 1 }], [{ expiresAt: 1 }]]);
  });
});
