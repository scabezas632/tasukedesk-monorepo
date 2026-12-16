import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { McpAttachmentDownloadLinkSchema } from '../mcp-attachment-download-link.schema.js';
import type { McpAttachmentDownloadLinkDoc } from '../mcp-attachment-download-link.schema.js';
import { MongoMcpAttachmentDownloadLinkStore } from '../mongo-mcp-attachment-download-link.store.js';
import { mcpAttachmentDownloadLinkStoreContract } from './mcp-attachment-download-link.store.contract.js';

describe('MongoMcpAttachmentDownloadLinkStore (tenant scoped)', () => {
  let db: TestDatabase;
  let model: Model<McpAttachmentDownloadLinkDoc>;
  let store: MongoMcpAttachmentDownloadLinkStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<McpAttachmentDownloadLinkDoc>('McpAttachmentDownloadLink', McpAttachmentDownloadLinkSchema);
    await model.init();
    store = new MongoMcpAttachmentDownloadLinkStore(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });

  mcpAttachmentDownloadLinkStoreContract(() => Promise.resolve({ store, reset: async () => void (await model.deleteMany({})) }));

  it('stores only the hash of the token and marks the link used', async () => {
    await model.deleteMany({});
    await store.save({
      tokenHash: 'a'.repeat(64),
      tenantId: (await import('../../../../../test/support/tenant.js')).TEST_TENANT_ID,
      ticketId: '00000000-0000-7000-8000-0000000000b1',
      attachmentId: '00000000-0000-7000-8000-0000000000f1',
      agentId: '00000000-0000-7000-8000-0000000000a1',
      mcpClient: 'claude',
      createdAt: new Date('2036-06-01T12:00:00Z'),
      expiresAt: new Date('2036-06-01T12:05:00Z'),
    });
    const stored = await model.collection.findOne({ _id: 'a'.repeat(64) as never });
    expect(stored).toMatchObject({ _id: 'a'.repeat(64), usedAt: null });
    expect(Object.keys(stored ?? {}).sort()).toEqual(['_id', 'agentId', 'attachmentId', 'createdAt', 'expiresAt', 'mcpClient', 'tenantId', 'ticketId', 'usedAt']);
    await store.consume('a'.repeat(64), new Date('2036-06-01T12:00:01Z'));
    expect((await model.collection.findOne({ _id: 'a'.repeat(64) as never }))?.['usedAt']).toEqual(new Date('2036-06-01T12:00:01Z'));
  });

  it('lets the database drop a link by TTL, an hour after it expired, and keeps one unique hash per link', async () => {
    const indexes = await model.collection.indexes();
    expect(indexes.some((index) => index.key['expiresAt'] === 1 && index.expireAfterSeconds === 3600)).toBe(true);
    expect(indexes.some((index) => index.key['tenantId'] === 1 && index.key['_id'] === 1)).toBe(true);
  });
});
