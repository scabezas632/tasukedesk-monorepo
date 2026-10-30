import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ScanStatus } from '../../../shared/kernel/attachment-file.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { SignatureAttachment } from '../../domain/signature-attachment.js';
import type { SignatureAttachmentRepository } from '../../domain/signature-attachment.repository.js';
import type { SignatureAttachmentDoc } from './signature-attachment.schema.js';

const toEntity = (doc: SignatureAttachmentDoc): SignatureAttachment => ({
  id: fromBinary(doc._id),
  productId: fromBinary(doc.productId),
  filename: doc.pii.filename,
  type: doc.type,
  size: doc.size,
  sha256: doc.sha256,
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
    const docs = await this.files.find({ productId: toBinary(product) }, { sort: { _id: 1 } });
    return docs.map(toEntity);
  }

  async find(productId: string, attachmentId: string): Promise<Option<SignatureAttachment>> {
    const [product, id] = [canonicalUuid(productId), canonicalUuid(attachmentId)];
    if (product === undefined || id === undefined) return None;
    const doc = await this.files.findOne({ _id: toBinary(id), productId: toBinary(product) });
    return doc === null ? None : Some(toEntity(doc));
  }

  async markDetached(productId: string, attachmentId: string, at: Date): Promise<void> {
    const [product, id] = [canonicalUuid(productId), canonicalUuid(attachmentId)];
    if (product === undefined || id === undefined) return;
    await this.files.updateOne({ _id: toBinary(id), productId: toBinary(product), detachedAt: null }, { $set: { detachedAt: at } });
  }
}
