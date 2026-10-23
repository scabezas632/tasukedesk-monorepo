import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ScanStatus } from '../../../shared/kernel/attachment-file.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { CannedResponseAttachment } from '../../domain/canned-response-attachment.js';
import type { CannedResponseAttachmentRepository } from '../../domain/canned-response-attachment.repository.js';
import type { CannedResponseAttachmentDoc } from './canned-response-attachment.schema.js';

const idsOf = (values: readonly string[]): string[] => [...new Set(values.flatMap((value) => canonicalUuid(value) ?? []))];

const toEntity = (doc: CannedResponseAttachmentDoc): CannedResponseAttachment =>
  CannedResponseAttachment.fromSnapshot({
    id: fromBinary(doc._id),
    cannedResponseId: fromBinary(doc.cannedResponseId),
    filename: doc.pii.filename,
    type: doc.type,
    size: doc.size,
    sha256: doc.sha256,
    scanStatus: doc.scanStatus as ScanStatus,
    uploadedBy: fromBinary(doc.uploadedBy),
    uploadedAt: doc.uploadedAt,
  });

/** `canned_response_attachments` (ADR-0078 §7) behind the tenant chokepoint (ADR-0030). */
export class MongoCannedResponseAttachmentRepository implements CannedResponseAttachmentRepository {
  constructor(private readonly files: TenantScopedCollection<CannedResponseAttachmentDoc>) {}

  async add(file: CannedResponseAttachment): Promise<void> {
    const s = file.toSnapshot();
    await this.files.create([
      {
        _id: toBinary(s.id),
        cannedResponseId: toBinary(s.cannedResponseId),
        type: s.type,
        size: s.size,
        sha256: s.sha256,
        scanStatus: s.scanStatus,
        uploadedBy: toBinary(s.uploadedBy),
        uploadedAt: s.uploadedAt,
        pii: { filename: s.filename },
      },
    ]);
  }

  async listOf(cannedResponseIds: readonly string[]): Promise<CannedResponseAttachment[]> {
    const replies = idsOf(cannedResponseIds);
    if (replies.length === 0) return [];
    const docs = await this.files.find({ cannedResponseId: { $in: replies.map(toBinary) } }, { sort: { _id: 1 } });
    return docs.map(toEntity);
  }

  /** One delete per file: a reply keeps at most ten (ADR-0078 §7). */
  async remove(ids: readonly string[]): Promise<void> {
    for (const id of idsOf(ids)) await this.files.deleteOne({ _id: toBinary(id) });
  }
}
