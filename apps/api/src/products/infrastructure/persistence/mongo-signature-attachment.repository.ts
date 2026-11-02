import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ScanStatus } from '../../../shared/kernel/attachment-file.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { SignatureAttachment } from '../../domain/signature-attachment.js';
import type { ExpirableSignatureTotals, SignatureAttachmentRepository } from '../../domain/signature-attachment.repository.js';
import type { SignatureAttachmentDoc } from './signature-attachment.schema.js';

/** A row no run claimed nor expired: the only rows `listOf`, `find` and the claim see (`isPurged` sees the others). */
const KEPT = { expiryState: { $exists: false } } as const;
const EXPIRING = 'EXPIRING';
const EXPIRED = 'EXPIRED';
const BY_DETACHMENT = { detachedAt: 1, _id: 1 } as const;

/** The kept files detached before `detachedBefore`, but for `excluding` (ids that are not ids name no file). */
const expirableFilter = (detachedBefore: Date, excluding: ReadonlySet<string>) => {
  const left = [...excluding].flatMap((id) => {
    const canonical = canonicalUuid(id);
    return canonical === undefined ? [] : [toBinary(canonical)];
  });
  return { detachedAt: { $ne: null, $lt: detachedBefore }, ...KEPT, ...(left.length === 0 ? {} : { _id: { $nin: left } }) };
};

/** Only for a row that is not expired: an expired one has no name nor hash any more. */
const toEntity = (doc: SignatureAttachmentDoc): SignatureAttachment => ({
  id: fromBinary(doc._id),
  productId: fromBinary(doc.productId),
  filename: doc.pii?.filename ?? '',
  type: doc.type,
  size: doc.size,
  sha256: doc.sha256 ?? '',
  scanStatus: doc.scanStatus as ScanStatus,
  uploadedBy: fromBinary(doc.uploadedBy),
  uploadedAt: doc.uploadedAt,
  detachedAt: doc.detachedAt ?? null,
});

/** `product_signature_attachments` (ADR-0087 §5) behind the tenant chokepoint (ADR-0030). A value that is not an id never reaches a store of BSON UUIDs. */
export class MongoSignatureAttachmentRepository implements SignatureAttachmentRepository {
  constructor(private readonly files: TenantScopedCollection<SignatureAttachmentDoc>) {}

  async add(file: SignatureAttachment): Promise<void> {
    await this.files.create([
      {
        _id: toBinary(file.id),
        productId: toBinary(file.productId),
        type: file.type,
        size: file.size,
        sha256: file.sha256,
        scanStatus: file.scanStatus,
        uploadedBy: toBinary(file.uploadedBy),
        uploadedAt: file.uploadedAt,
        detachedAt: file.detachedAt,
        pii: { filename: file.filename },
      },
    ]);
  }

  async listOf(productId: string): Promise<SignatureAttachment[]> {
    const product = canonicalUuid(productId);
    if (product === undefined) return [];
    const docs = await this.files.find({ productId: toBinary(product), ...KEPT }, { sort: { _id: 1 } });
    return docs.map(toEntity);
  }

  async find(productId: string, attachmentId: string): Promise<Option<SignatureAttachment>> {
    const [product, id] = [canonicalUuid(productId), canonicalUuid(attachmentId)];
    if (product === undefined || id === undefined) return None;
    const doc = await this.files.findOne({ _id: toBinary(id), productId: toBinary(product), ...KEPT });
    return doc === null ? None : Some(toEntity(doc));
  }

  async isPurged(productId: string, attachmentId: string): Promise<boolean> {
    const [product, id] = [canonicalUuid(productId), canonicalUuid(attachmentId)];
    if (product === undefined || id === undefined) return false;
    return (await this.files.findOne({ _id: toBinary(id), productId: toBinary(product), expiryState: { $in: [EXPIRING, EXPIRED] } })) !== null;
  }

  async markDetached(productId: string, attachmentId: string, at: Date): Promise<void> {
    const [product, id] = [canonicalUuid(productId), canonicalUuid(attachmentId)];
    if (product === undefined || id === undefined) return;
    await this.files.updateOne({ _id: toBinary(id), productId: toBinary(product), detachedAt: null, ...KEPT }, { $set: { detachedAt: at } });
  }

  async findExpirable(detachedBefore: Date, limit: number, excluding: ReadonlySet<string> = new Set()): Promise<SignatureAttachment[]> {
    return (await this.files.find(expirableFilter(detachedBefore, excluding), { sort: BY_DETACHMENT, limit })).map(toEntity);
  }

  /** The sizes only, summed as the cursor goes: the chokepoint offers no aggregation pipeline (ADR-0030). */
  async countExpirable(detachedBefore: Date, excluding: ReadonlySet<string> = new Set()): Promise<ExpirableSignatureTotals> {
    let count = 0;
    let bytes = 0;
    await this.files.driver.each(expirableFilter(detachedBefore, excluding), { projection: { size: 1 } }, (doc) => {
      count += 1;
      bytes += doc.size;
    });
    return { count, bytes };
  }

  async findExpiring(limit: number): Promise<SignatureAttachment[]> {
    return (await this.files.find({ expiryState: EXPIRING }, { sort: BY_DETACHMENT, limit })).map(toEntity);
  }

  async claimForExpiry(attachmentId: string): Promise<boolean> {
    const id = canonicalUuid(attachmentId);
    if (id === undefined) return false;
    const { matchedCount } = await this.files.updateOne({ _id: toBinary(id), detachedAt: { $ne: null }, ...KEPT }, { $set: { expiryState: EXPIRING } });
    return matchedCount === 1;
  }

  async releaseExpiryClaim(attachmentId: string): Promise<boolean> {
    const id = canonicalUuid(attachmentId);
    if (id === undefined) return false;
    const { matchedCount } = await this.files.updateOne({ _id: toBinary(id), expiryState: EXPIRING }, { $unset: { expiryState: '' } });
    return matchedCount === 1;
  }

  async markExpired(attachmentId: string, at: Date): Promise<boolean> {
    const id = canonicalUuid(attachmentId);
    if (id === undefined) return false;
    const { matchedCount } = await this.files.updateOne(
      { _id: toBinary(id), expiryState: EXPIRING },
      { $set: { expiryState: EXPIRED, expiredAt: at }, $unset: { pii: '', sha256: '' } }, // ADR-0072 §8: nothing of the name nor of the content is left
    );
    return matchedCount === 1;
  }
}
