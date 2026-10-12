import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { expectOk } from '../../../../../test/support/result.js';
import { Attachment, AttachmentLimits, ScanStatus } from '../../../domain/attachment.js';
import { AttachmentSchema } from '../attachment.schema.js';
import type { AttachmentDoc } from '../attachment.schema.js';
import { MongoAttachmentRepository } from '../mongo-attachment.repository.js';
import { attachmentRepositoryContract } from './attachment.repository.contract.js';

describe('MongoAttachmentRepository', () => {
  let db: TestDatabase;
  let attachments: Model<AttachmentDoc>;
  let repository: MongoAttachmentRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    attachments = db.connection.model<AttachmentDoc>('Attachment', AttachmentSchema);
    await attachments.init();
    repository = new MongoAttachmentRepository(scoped(attachments));
  });
  afterAll(async () => {
    await db.close();
  });

  attachmentRepositoryContract(() => Promise.resolve({ repository, reset: async () => void (await attachments.deleteMany({})) }));

  it('keeps the file name under pii, apart from the facts, and every index starts with the tenant (ADR-0030)', async () => {
    const indexes = await attachments.collection.indexes();
    expect(indexes.filter((index) => index.name !== '_id_').every((index) => Object.keys(index.key)[0] === 'tenantId')).toBe(true);
    const attachment = expectOk(
      Attachment.upload(
        { id: '00000000-0000-7000-8000-000000000f99', ticketId: '00000000-0000-7000-8000-0000000000a1', agentId: '00000000-0000-7000-8000-0000000000e1', filename: 'Jane Canary - RUT.pdf', type: 'pdf', size: 9, sha256: 'c'.repeat(64), scanStatus: ScanStatus.NOT_SCANNED, uploadedAt: new Date() },
        AttachmentLimits.DEFAULTS,
      ),
    );
    await repository.add(attachment);
    const { pii, ...facts } = (await attachments.findOne({}).lean<AttachmentDoc>()) as AttachmentDoc;
    expect(pii).toEqual({ filename: 'Jane Canary - RUT.pdf' });
    expect(JSON.stringify(facts)).not.toContain('Canary');
  });
});
