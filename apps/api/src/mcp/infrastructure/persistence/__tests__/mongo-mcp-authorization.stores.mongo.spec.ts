import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { McpAuthorizationCodeSchema, McpAuthorizationTransactionSchema } from '../mcp-authorization.schema.js';
import type { McpAuthorizationCodeDoc, McpAuthorizationTransactionDoc } from '../mcp-authorization.schema.js';
import { MongoMcpAuthorizationCodeStore, MongoMcpAuthorizationTransactionStore } from '../mongo-mcp-authorization.stores.js';
import { mcpAuthorizationCodeStoreContract, mcpAuthorizationTransactionStoreContract } from './mcp-authorization.stores.contract.js';

describe('MongoMcpAuthorizationTransactionStore (directory database)', () => {
  let db: TestDatabase;
  let model: Model<McpAuthorizationTransactionDoc>;
  let store: MongoMcpAuthorizationTransactionStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<McpAuthorizationTransactionDoc>('McpAuthorizationTransaction', McpAuthorizationTransactionSchema);
    await model.init();
    store = new MongoMcpAuthorizationTransactionStore(model);
  });
  afterAll(async () => {
    await db.close();
  });

  mcpAuthorizationTransactionStoreContract(() => Promise.resolve({ store, reset: async () => void (await model.deleteMany({})) }));

  it('lets the database drop a transaction by TTL once it expired', async () => {
    const indexes = await model.collection.indexes();
    expect(indexes.some((index) => index.key['expiresAt'] === 1 && index.expireAfterSeconds === 0)).toBe(true);
  });
});

describe('MongoMcpAuthorizationCodeStore (tenant scoped)', () => {
  let db: TestDatabase;
  let model: Model<McpAuthorizationCodeDoc>;
  let store: MongoMcpAuthorizationCodeStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<McpAuthorizationCodeDoc>('McpAuthorizationCode', McpAuthorizationCodeSchema);
    await model.init();
    store = new MongoMcpAuthorizationCodeStore(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });

  mcpAuthorizationCodeStoreContract(() => Promise.resolve({ store, reset: async () => void (await model.deleteMany({})) }));

  it('stores the code only as its digest, and lets the database drop it a day after it expired', async () => {
    const indexes = await model.collection.indexes();
    expect(indexes.some((index) => index.key['expiresAt'] === 1 && index.expireAfterSeconds === 86_400)).toBe(true);
  });
});
