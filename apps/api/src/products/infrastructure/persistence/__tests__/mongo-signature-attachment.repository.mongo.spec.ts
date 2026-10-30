import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { MongoSignatureAttachmentRepository } from '../mongo-signature-attachment.repository.js';
import { SIGNATURE_ATTACHMENTS_COLLECTION, SignatureAttachmentSchema } from '../signature-attachment.schema.js';
import type { SignatureAttachmentDoc } from '../signature-attachment.schema.js';
import { aSignatureFile, signatureAttachmentRepositoryContract } from './signature-attachment.repository.contract.js';

describe('MongoSignatureAttachmentRepository', () => {
  let db: TestDatabase;
  let files: Model<SignatureAttachmentDoc>;
  let repository: MongoSignatureAttachmentRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    files = db.connection.model<SignatureAttachmentDoc>('SignatureAttachment', SignatureAttachmentSchema);
    await files.init();
    repository = new MongoSignatureAttachmentRepository(scoped(files));
  });
  afterAll(async () => {
    await db.close();
  });

  signatureAttachmentRepositoryContract(() => Promise.resolve({ repository, reset: async () => void (await files.deleteMany({})) }));

  it('keeps the name a person gave the file under pii, and the ids as BSON UUIDs, in its own collection', async () => {
    await files.deleteMany({});
    await repository.add(aSignatureFile(1));
    const raw = await db.connection.collection(SIGNATURE_ATTACHMENTS_COLLECTION).findOne({ _id: toBinary(aSignatureFile(1).id) });
    expect(SIGNATURE_ATTACHMENTS_COLLECTION).toBe('product_signature_attachments');
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'detachedAt', 'pii', 'productId', 'scanStatus', 'sha256', 'size', 'tenantId', 'type', 'uploadedAt', 'uploadedBy']);
    expect(raw?.['pii']).toEqual({ filename: 'logo-1.png' });
    expect([raw?.['_id'], raw?.['productId'], raw?.['uploadedBy']].map((value) => (value as { sub_type: number }).sub_type)).toEqual([4, 4, 4]);
  });

  it('keeps of an expired file only its id, product, type, size, scan and dates: no name, no hash (ADR-0072 §8)', async () => {
    await files.deleteMany({});
    const at = new Date('2027-01-01T00:00:00.000Z');
    await repository.add(aSignatureFile(1, { detachedAt: new Date('2026-10-30T11:00:00.000Z') }));
    expect(await repository.claimForExpiry(aSignatureFile(1).id)).toBe(true);
    expect((await db.connection.collection(SIGNATURE_ATTACHMENTS_COLLECTION).findOne({ _id: toBinary(aSignatureFile(1).id) }))?.['expiryState']).toBe('EXPIRING');
    expect(await repository.markExpired(aSignatureFile(1).id, at)).toBe(true);
    const raw = await db.connection.collection(SIGNATURE_ATTACHMENTS_COLLECTION).findOne({ _id: toBinary(aSignatureFile(1).id) });
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'detachedAt', 'expiredAt', 'expiryState', 'productId', 'scanStatus', 'size', 'tenantId', 'type', 'uploadedAt', 'uploadedBy']);
    expect([raw?.['expiryState'], raw?.['expiredAt']]).toEqual(['EXPIRED', at]);
  });

  it('finds the detached files of an organization by an index that starts with the tenant', async () => {
    const indexes = (await files.collection.indexes()).map((index) => index.key);
    expect(indexes).toContainEqual({ tenantId: 1, detachedAt: 1, _id: 1 });
  });

  it('lists the files of a product by an index that starts with the tenant', async () => {
    const indexes = (await files.collection.indexes()).map((index) => index.key);
    expect(indexes).toContainEqual({ tenantId: 1, productId: 1, _id: 1 });
  });
});
