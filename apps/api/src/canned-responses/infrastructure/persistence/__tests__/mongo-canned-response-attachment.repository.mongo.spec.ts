import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { CannedResponseAttachmentSchema } from '../canned-response-attachment.schema.js';
import type { CannedResponseAttachmentDoc } from '../canned-response-attachment.schema.js';
import { MongoCannedResponseAttachmentRepository } from '../mongo-canned-response-attachment.repository.js';
import { cannedResponseAttachmentRepositoryContract } from './canned-response-attachment.repository.contract.js';

describe('MongoCannedResponseAttachmentRepository', () => {
  let db: TestDatabase;
  let files: Model<CannedResponseAttachmentDoc>;
  let repository: MongoCannedResponseAttachmentRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    files = db.connection.model<CannedResponseAttachmentDoc>('CannedResponseAttachment', CannedResponseAttachmentSchema);
    await files.init();
    repository = new MongoCannedResponseAttachmentRepository(scoped(files));
  });
  afterAll(async () => {
    await db.close();
  });

  cannedResponseAttachmentRepositoryContract(() => Promise.resolve({ repository, reset: async () => void (await files.deleteMany({})) }));

  it('keeps the name under pii and lists by reply through an index that starts with the tenant', async () => {
    const indexes = await files.collection.indexes();
    expect(indexes.some((index) => Object.keys(index.key).join(',') === 'tenantId,cannedResponseId,_id')).toBe(true);
    expect(CannedResponseAttachmentSchema.path('pii.filename')).toBeDefined();
  });
});
