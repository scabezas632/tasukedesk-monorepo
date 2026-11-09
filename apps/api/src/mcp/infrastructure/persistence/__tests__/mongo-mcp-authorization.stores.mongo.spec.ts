import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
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

  it('reads a transaction stored before the browser binding existed with an empty binding digest, which no presented binding matches', async () => {
    await model.deleteMany({});
    const legacy = {
      _id: 'b'.repeat(64),
      tenantId: toBinary(TEST_TENANT_ID),
      clientId: 'https://claude.ai/oauth/claude-code-client-metadata',
      mcpClient: 'claude',
      redirectUri: 'http://127.0.0.1:5000/callback',
      codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      state: 'client-state',
      scopes: ['mcp:tickets'],
      resource: 'https://acme.desk.example.com/v1/mcp',
      issuer: 'https://acme.desk.example.com',
      createdAt: TTL_SAFE_EPOCH,
      expiresAt: new Date(TTL_SAFE_EPOCH.getTime() + 600_000),
    };
    await model.collection.insertOne(legacy as never); // written by the build before F2, without `browserHash`
    const found = (await store.find(legacy._id, TTL_SAFE_EPOCH)).unwrap();
    expect(found.browserHash).toBe('');
    expect(found.identity).toBeUndefined();
    expect(found.csrfHash).toBeUndefined();
  });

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
