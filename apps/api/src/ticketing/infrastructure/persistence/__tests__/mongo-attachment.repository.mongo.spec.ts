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

  it('reads the held files through a partial index that holds nothing else, without sorting in memory (ADR-0193 §3)', async () => {
    await attachments.deleteMany({});
    const ids = Array.from({ length: 40 }, (_, index) => `00000000-0000-7000-8000-${String(index + 1).padStart(12, '0')}`);
    for (const [index, id] of ids.entries()) {
      const scanStatus = index % 10 === 0 ? ScanStatus.PENDING : ScanStatus.NOT_SCANNED;
      const file = { id, ticketId: '00000000-0000-7000-8000-0000000000a1', messageId: '00000000-0000-7000-8000-0000000000d1', contactId: '00000000-0000-7000-8000-0000000000c1', filename: 'a.pdf', type: 'pdf', size: 9, sha256: 'c'.repeat(64), scanStatus, receivedAt: new Date(1_800_000_000_000 - index), derived: false } as const;
      await repository.add(expectOk(Attachment.received(file, AttachmentLimits.DEFAULTS)));
    }
    const [row] = await attachments.find({}).lean<AttachmentDoc[]>();
    const plan = (await attachments.collection
      .find({ tenantId: row?.tenantId, scanStatus: 'PENDING', state: { $in: ['PENDING', 'LINKED'] } })
      .sort({ 'scanTry.at': 1, uploadedAt: 1, _id: 1 })
      .limit(20)
      .explain('executionStats')) as { readonly queryPlanner: { readonly winningPlan: unknown }; readonly executionStats: { readonly totalDocsExamined: number; readonly nReturned: number } };
    const winner = JSON.stringify(plan.queryPlanner.winningPlan);
    expect(winner).toContain('tenantId_1_scanStatus_1_scanTry.at_1_uploadedAt_1__id_1');
    expect(winner).not.toContain('"SORT"');
    expect([plan.executionStats.totalDocsExamined, plan.executionStats.nReturned]).toEqual([4, 4]);
  });

  // ADR-0072 §8: nothing of the name nor of the content is left in the store once a file expired, not even an empty field.
  it('stores an expired file without its name and its SHA-256', async () => {
    await attachments.deleteMany({});
    const ticketId = '00000000-0000-7000-8000-0000000000a1';
    const agentId = '00000000-0000-7000-8000-0000000000e1';
    const attachment = expectOk(
      Attachment.upload({ id: '00000000-0000-7000-8000-000000000f98', ticketId, agentId, filename: 'Jane Canary - RUT.pdf', type: 'pdf', size: 9, sha256: 'c'.repeat(64), scanStatus: ScanStatus.NOT_SCANNED, uploadedAt: new Date() }, AttachmentLimits.DEFAULTS),
    );
    await repository.add(attachment);
    expectOk(attachment.linkTo('00000000-0000-7000-8000-0000000000d1', { ticketId, agentId }));
    await repository.link(attachment);
    await repository.claimForExpiry(attachment.id);
    await repository.markExpired(attachment.id, new Date('2027-01-11T03:00:00.000Z'));
    const stored = (await attachments.findOne({}).lean<Record<string, unknown>>()) as Record<string, unknown>;
    expect(stored).not.toHaveProperty('sha256');
    expect(stored).not.toHaveProperty('pii');
    expect(stored).toMatchObject({ state: 'EXPIRED', expiredAt: new Date('2027-01-11T03:00:00.000Z'), size: 9, type: 'pdf' });
    expect(JSON.stringify(stored)).not.toContain('Canary');
  });

  it('reads a row stored before ADR-0072 (no expiredAt) as it was', async () => {
    await attachments.deleteMany({});
    const attachment = expectOk(
      Attachment.upload(
        { id: '00000000-0000-7000-8000-000000000f97', ticketId: '00000000-0000-7000-8000-0000000000a1', agentId: '00000000-0000-7000-8000-0000000000e1', filename: 'factura.pdf', type: 'pdf', size: 9, sha256: 'c'.repeat(64), scanStatus: ScanStatus.NOT_SCANNED, uploadedAt: new Date() },
        AttachmentLimits.DEFAULTS,
      ),
    );
    await repository.add(attachment);
    await attachments.collection.updateOne({}, { $unset: { expiredAt: '' } });
    expect((await repository.findById(attachment.id)).unwrap().toSnapshot()).toEqual(attachment.toSnapshot());
  });

  it('has the index the expiry of a ticket\'s files reads (ADR-0072 §7)', async () => {
    const indexes = await attachments.collection.indexes();
    expect(indexes.some((index) => JSON.stringify(index.key) === JSON.stringify({ tenantId: 1, state: 1, ticketId: 1 }))).toBe(true);
  });
});
