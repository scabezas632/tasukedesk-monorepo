import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { Attachment, AttachmentState } from '../../domain/attachment.js';
import type { AttachmentState as State, ScanStatus } from '../../domain/attachment.js';
import type { AttachmentRepository } from '../../domain/attachment.repository.js';
import type { AttachmentType } from '../../domain/attachment-type.js';
import type { AttachmentDoc } from './attachment.schema.js';

const toAggregate = (doc: AttachmentDoc): Attachment =>
  Attachment.fromSnapshot({
    id: fromBinary(doc._id),
    ticketId: fromBinary(doc.ticketId),
    uploadedBy: fromBinary(doc.uploadedBy),
    uploadedAt: doc.uploadedAt,
    type: doc.type as AttachmentType,
    size: doc.size,
    sha256: doc.sha256,
    scanStatus: doc.scanStatus as ScanStatus,
    filename: doc.pii.filename,
    state: doc.state as State,
    messageId: doc.messageId === null || doc.messageId === undefined ? null : fromBinary(doc.messageId),
    ...(doc.derived === true ? { derived: true } : {}),
  });

const idsOf = (values: readonly string[]): string[] => [...new Set(values.flatMap((value) => canonicalUuid(value) ?? []))];

/** The `attachments` collection behind the tenant chokepoint (ADR-0030). Every write that races (a link, the cleanup's claim) is a conditional update. */
export class MongoAttachmentRepository implements AttachmentRepository {
  constructor(private readonly attachments: TenantScopedCollection<AttachmentDoc>) {}

  async add(attachment: Attachment): Promise<void> {
    const s = attachment.toSnapshot();
    await this.attachments.create([
      {
        _id: toBinary(s.id),
        ticketId: toBinary(s.ticketId),
        messageId: s.messageId === null ? null : toBinary(s.messageId),
        state: s.state,
        uploadedBy: toBinary(s.uploadedBy),
        uploadedAt: s.uploadedAt,
        type: s.type,
        size: s.size,
        sha256: s.sha256,
        scanStatus: s.scanStatus,
        ...(s.derived === true ? { derived: true } : {}),
        pii: { filename: s.filename },
      },
    ]);
  }

  async findById(attachmentId: string): Promise<Option<Attachment>> {
    const id = canonicalUuid(attachmentId);
    if (id === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.attachments.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByIds(attachmentIds: readonly string[]): Promise<readonly Attachment[]> {
    const ids = idsOf(attachmentIds);
    if (ids.length === 0) return [];
    return (await this.attachments.find({ _id: { $in: ids.map(toBinary) } })).map(toAggregate);
  }

  async findByMessages(messageIds: readonly string[]): Promise<readonly Attachment[]> {
    const ids = idsOf(messageIds);
    if (ids.length === 0) return [];
    return (await this.attachments.find({ messageId: { $in: ids.map(toBinary) } }, { sort: { uploadedAt: 1, _id: 1 } })).map(toAggregate);
  }

  async link(attachment: Attachment): Promise<boolean> {
    const s = attachment.toSnapshot();
    if (s.messageId === null) throw new Error('Only a linked attachment is saved as linked');
    const { matchedCount } = await this.attachments.updateOne({ _id: toBinary(s.id), state: AttachmentState.PENDING }, { $set: { state: AttachmentState.LINKED, messageId: toBinary(s.messageId) } });
    return matchedCount === 1;
  }

  async findPurgeable(uploadedBefore: Date, limit: number): Promise<readonly Attachment[]> {
    const docs = await this.attachments.find(
      { $or: [{ state: AttachmentState.PENDING, uploadedAt: { $lte: uploadedBefore } }, { state: AttachmentState.DELETING }] },
      { sort: { uploadedAt: 1, _id: 1 }, limit },
    );
    return docs.map(toAggregate);
  }

  async claimForDeletion(attachmentId: string): Promise<boolean> {
    const id = canonicalUuid(attachmentId);
    if (id === undefined) return false;
    const { matchedCount } = await this.attachments.updateOne({ _id: toBinary(id), state: { $in: [AttachmentState.PENDING, AttachmentState.DELETING] } }, { $set: { state: AttachmentState.DELETING } });
    return matchedCount === 1;
  }

  async remove(attachmentId: string): Promise<void> {
    const id = canonicalUuid(attachmentId);
    if (id === undefined) return;
    await this.attachments.deleteOne({ _id: toBinary(id) });
  }

  async oldestPendingUploadedAt(): Promise<Option<Date>> {
    const doc = await this.attachments.findOne({ state: AttachmentState.PENDING }, { sort: { uploadedAt: 1 }, projection: { uploadedAt: 1 } });
    return doc === null ? None : Some(doc.uploadedAt);
  }
}
