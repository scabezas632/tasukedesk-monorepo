import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { Attachment, AttachmentRetentionStart, AttachmentState, AttachmentUploaderType, ScanStatus } from '../../domain/attachment.js';
import type { AttachmentSnapshot, SettledScan, StoredAttachmentSnapshot } from '../../domain/attachment.js';
import type { AttachmentRepository, ExpirableAttachments, ExpirableTotals } from '../../domain/attachment.repository.js';
import type { AttachmentType } from '../../domain/attachment-type.js';
import type { AttachmentDoc } from './attachment.schema.js';

function snapshotOf(doc: AttachmentDoc): AttachmentSnapshot {
  const facts = {
    id: fromBinary(doc._id),
    ticketId: doc.ticketId === null || doc.ticketId === undefined ? null : fromBinary(doc.ticketId),
    uploadedBy: fromBinary(doc.uploadedBy),
    uploadedAt: doc.uploadedAt,
    type: doc.type as AttachmentType,
    size: doc.size,
    scanStatus: doc.scanStatus as ScanStatus,
    messageId: doc.messageId === null || doc.messageId === undefined ? null : fromBinary(doc.messageId),
    ...(doc.uploaderType === AttachmentUploaderType.CONTACT ? { uploaderType: AttachmentUploaderType.CONTACT } : {}),
    ...(doc.productId === undefined || doc.productId === null ? {} : { productId: fromBinary(doc.productId) }),
    ...(doc.groupId === undefined || doc.groupId === null ? {} : { groupId: fromBinary(doc.groupId) }),
    ...(doc.customFieldId === undefined || doc.customFieldId === null ? {} : { customFieldId: fromBinary(doc.customFieldId) }),
    ...(doc.derived === true ? { derived: true } : {}),
    ...(typeof doc.externalId === 'string' ? { externalId: doc.externalId } : {}),
  };
  if (doc.state === AttachmentState.EXPIRED) {
    if (doc.expiredAt === undefined) throw new Error('An expired attachment row has no expiredAt');
    return { ...facts, state: AttachmentState.EXPIRED, filename: null, sha256: null, expiredAt: doc.expiredAt };
  }
  // Every row but an expired one has its name and its SHA-256 (the rows stored before ADR-0072 included): a missing one is a broken row, a fault.
  if (doc.pii?.filename === undefined || doc.sha256 === undefined) throw new Error('An attachment row has no name or SHA-256');
  return { ...facts, state: doc.state as StoredAttachmentSnapshot['state'], filename: doc.pii.filename, sha256: doc.sha256, expiredAt: null };
}

const toAggregate = (doc: AttachmentDoc): Attachment => Attachment.fromSnapshot(snapshotOf(doc));

/** The query of the files the expiry selects (ADR-0072 §7): `null` when it can select none (no ticket id among the values). */
function expirableFilter(query: ExpirableAttachments): Record<string, unknown> | null {
  if (query.mode === AttachmentRetentionStart.UPLOADED) {
    const except = idsOf(query.except).map(toBinary);
    return { state: AttachmentState.LINKED, uploadedAt: { $lt: query.uploadedBefore }, ...(except.length === 0 ? {} : { ticketId: { $nin: except } }) };
  }
  const ticketIds = idsOf(query.ticketIds);
  return ticketIds.length === 0 ? null : { state: AttachmentState.LINKED, ticketId: { $in: ticketIds.map(toBinary) } };
}

/** The states of a file linked to a ticket: its bytes are there, being deleted by the expiry, or gone (ADR-0072). */
const STORED_STATES = [AttachmentState.LINKED, AttachmentState.EXPIRING, AttachmentState.EXPIRED];

/** The states of a file the scanner may still answer for (`Attachment.isHeldByScan`): its bytes are in the store and nothing is deleting them. */
/** A file the retention took is not held any more: there is nothing left to scan. */
export const HELD_STATES = [AttachmentState.PENDING, AttachmentState.LINKED];

const idsOf = (values: readonly string[]): string[] => [...new Set(values.flatMap((value) => canonicalUuid(value) ?? []))];

/** The `attachments` collection behind the tenant chokepoint (ADR-0030). Every write that races (a link, the cleanup's claim) is a conditional update. */
export class MongoAttachmentRepository implements AttachmentRepository {
  constructor(private readonly attachments: TenantScopedCollection<AttachmentDoc>) {}

  async add(attachment: Attachment): Promise<void> {
    const s = attachment.toSnapshot();
    await this.attachments.create([
      {
        _id: toBinary(s.id),
        ticketId: s.ticketId === null ? null : toBinary(s.ticketId),
        messageId: s.messageId === null ? null : toBinary(s.messageId),
        state: s.state,
        uploadedBy: toBinary(s.uploadedBy),
        ...(s.uploaderType === undefined ? {} : { uploaderType: s.uploaderType }),
        ...(s.productId === undefined ? {} : { productId: toBinary(s.productId) }),
        ...(s.groupId === undefined ? {} : { groupId: toBinary(s.groupId) }),
        uploadedAt: s.uploadedAt,
        type: s.type,
        size: s.size,
        scanStatus: s.scanStatus,
        ...(s.customFieldId === undefined ? {} : { customFieldId: toBinary(s.customFieldId) }),
        ...(s.derived === true ? { derived: true } : {}),
        ...(s.externalId === undefined ? {} : { externalId: s.externalId }),
        // ADR-0095 §4: only the copy of an expired file is added expired, without its name nor its SHA-256 (ADR-0072 §8).
        ...(s.state === AttachmentState.EXPIRED ? { expiredAt: s.expiredAt } : { sha256: s.sha256, pii: { filename: s.filename } }),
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
    // ADR-0143 §7: a file a customer gives a FILE field after sending has no message, only its field.
    if (s.ticketId === null || (s.messageId === null && s.customFieldId === undefined)) throw new Error('Only a linked attachment is saved as linked');
    // The ticket is set too: a contact's upload gets it only now (ADR-0111 §1); an agent's keeps the one it had.
    const { matchedCount } = await this.attachments.updateOne(
      { _id: toBinary(s.id), state: AttachmentState.PENDING },
      { $set: { state: AttachmentState.LINKED, messageId: s.messageId === null ? null : toBinary(s.messageId), ticketId: toBinary(s.ticketId), ...(s.customFieldId === undefined ? {} : { customFieldId: toBinary(s.customFieldId) }) } },
    );
    return matchedCount === 1;
  }

  async putInField(attachmentId: string, customFieldId: string): Promise<boolean> {
    const [id, field] = [canonicalUuid(attachmentId), canonicalUuid(customFieldId)];
    if (id === undefined || field === undefined) return false;
    // `$exists: false` is the "in no field" of a row of before ADR-0143; a left field is unset, never null.
    const { matchedCount } = await this.attachments.updateOne({ _id: toBinary(id), state: AttachmentState.LINKED, customFieldId: { $exists: false } }, { $set: { customFieldId: toBinary(field) } });
    return matchedCount === 1;
  }

  async takeOutOfField(attachmentId: string, customFieldId: string): Promise<boolean> {
    const [id, field] = [canonicalUuid(attachmentId), canonicalUuid(customFieldId)];
    if (id === undefined || field === undefined) return false;
    const { matchedCount } = await this.attachments.updateOne({ _id: toBinary(id), customFieldId: toBinary(field) }, { $unset: { customFieldId: '' } });
    return matchedCount === 1;
  }

  /** Served by the `{ tenantId, state, ticketId }` index of the expiry (a file in a field has bytes, or what is left of them), then filtered by the field: a ticket has few files. */
  async findInFields(ticketId: string): Promise<readonly Attachment[]> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return [];
    return (await this.attachments.find({ state: { $in: STORED_STATES }, ticketId: toBinary(id), customFieldId: { $exists: true } }, { sort: { uploadedAt: 1, _id: 1 } })).map(toAggregate);
  }

  /** Served by the same index (the states a file with bytes, or what is left of them, can have). */
  async findWithoutMessage(ticketId: string): Promise<readonly Attachment[]> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return [];
    return (await this.attachments.find({ state: { $in: STORED_STATES }, ticketId: toBinary(id), messageId: null }, { sort: { uploadedAt: 1, _id: 1 } })).map(toAggregate);
  }

  async unlink(attachmentId: string, messageId: string): Promise<boolean> {
    const [id, message] = [canonicalUuid(attachmentId), canonicalUuid(messageId)];
    if (id === undefined || message === undefined) return false;
    const { matchedCount } = await this.attachments.updateOne({ _id: toBinary(id), state: AttachmentState.LINKED, messageId: toBinary(message) }, { $set: { state: AttachmentState.PENDING, messageId: null } });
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

  /** Served by the `{ tenantId, state, uploadedAt }` index: pending rows are few, since the cleanup deletes them after a day. */
  async countPendingOfContact(contactId: string): Promise<number> {
    const id = canonicalUuid(contactId);
    if (id === undefined) return 0;
    return this.attachments.countDocuments({ state: AttachmentState.PENDING, uploaderType: AttachmentUploaderType.CONTACT, uploadedBy: toBinary(id) });
  }

  async oldestPendingUploadedAt(): Promise<Option<Date>> {
    const doc = await this.attachments.findOne({ state: AttachmentState.PENDING }, { sort: { uploadedAt: 1 }, projection: { uploadedAt: 1 } });
    return doc === null ? None : Some(doc.uploadedAt);
  }

  async findExpirable(query: ExpirableAttachments, limit: number): Promise<readonly Attachment[]> {
    const filter = expirableFilter(query);
    if (filter === null) return [];
    return (await this.attachments.find(filter, { sort: { uploadedAt: 1, _id: 1 }, limit })).map(toAggregate);
  }

  /**
   * The sizes only, summed here as the cursor goes: the chokepoint offers no aggregation pipeline (ADR-0030), and the files of an organization never sit in
   * memory together. A preview reads one small field per file, a page of tickets at a time in the `TICKET_RESOLVED` mode.
   */
  async countExpirable(query: ExpirableAttachments): Promise<ExpirableTotals> {
    const filter = expirableFilter(query);
    if (filter === null) return { count: 0, bytes: 0 };
    let count = 0;
    let bytes = 0;
    await this.attachments.driver.each(filter, { projection: { size: 1 } }, (doc) => {
      count += 1;
      bytes += doc.size;
    });
    return { count, bytes };
  }

  async findExpiring(limit: number): Promise<readonly Attachment[]> {
    return (await this.attachments.find({ state: AttachmentState.EXPIRING }, { sort: { uploadedAt: 1, _id: 1 }, limit })).map(toAggregate);
  }

  async claimForExpiry(attachmentId: string): Promise<boolean> {
    const id = canonicalUuid(attachmentId);
    if (id === undefined) return false;
    const { matchedCount } = await this.attachments.updateOne({ _id: toBinary(id), state: AttachmentState.LINKED }, { $set: { state: AttachmentState.EXPIRING } });
    return matchedCount === 1;
  }

  async releaseExpiryClaim(attachmentId: string): Promise<boolean> {
    const id = canonicalUuid(attachmentId);
    if (id === undefined) return false;
    const { matchedCount } = await this.attachments.updateOne({ _id: toBinary(id), state: AttachmentState.EXPIRING }, { $set: { state: AttachmentState.LINKED } });
    return matchedCount === 1;
  }

  async markExpired(attachmentId: string, now: Date): Promise<boolean> {
    const id = canonicalUuid(attachmentId);
    if (id === undefined) return false;
    const { matchedCount } = await this.attachments.updateOne(
      { _id: toBinary(id), state: AttachmentState.EXPIRING },
      { $set: { state: AttachmentState.EXPIRED, expiredAt: now }, $unset: { pii: '', sha256: '' } }, // ADR-0072 §8: nothing of the name nor of the content is left
    );
    return matchedCount === 1;
  }

  async finishCopy(attachmentId: string): Promise<boolean> {
    const id = canonicalUuid(attachmentId);
    if (id === undefined) return false;
    const { matchedCount } = await this.attachments.updateOne({ _id: toBinary(id), state: AttachmentState.COPYING }, { $set: { state: AttachmentState.LINKED } });
    return matchedCount === 1;
  }

  async markCopyLost(attachmentId: string, now: Date): Promise<boolean> {
    const id = canonicalUuid(attachmentId);
    if (id === undefined) return false;
    const { matchedCount } = await this.attachments.updateOne(
      { _id: toBinary(id), state: AttachmentState.COPYING },
      { $set: { state: AttachmentState.EXPIRED, expiredAt: now }, $unset: { pii: '', sha256: '' } }, // ADR-0072 §8: nothing of the name nor of the content is left
    );
    return matchedCount === 1;
  }

  /** Served by the partial `{ tenantId, scanStatus, scanTry.at, uploadedAt }` index, which holds the held files only. A row without a try sorts first. */
  async findHeldByScan(limit: number): Promise<readonly Attachment[]> {
    return (await this.attachments.find({ scanStatus: ScanStatus.PENDING, state: { $in: HELD_STATES } }, { sort: { 'scanTry.at': 1, uploadedAt: 1, _id: 1 }, limit })).map(toAggregate);
  }

  async settleScan(attachmentId: string, scanStatus: SettledScan): Promise<boolean> {
    const id = canonicalUuid(attachmentId);
    if (id === undefined) return false;
    const { matchedCount } = await this.attachments.updateOne({ _id: toBinary(id), scanStatus: ScanStatus.PENDING, state: { $in: HELD_STATES } }, { $set: { scanStatus }, $unset: { scanTry: '' } });
    return matchedCount === 1;
  }

  async noteScanTry(attachmentId: string, at: Date, failed: boolean): Promise<number> {
    const id = canonicalUuid(attachmentId);
    if (id === undefined) return 0;
    const row = await this.attachments.findOneAndUpdate(
      { _id: toBinary(id), scanStatus: ScanStatus.PENDING, state: { $in: HELD_STATES } },
      { $set: { 'scanTry.at': at }, $inc: { 'scanTry.failures': failed ? 1 : 0 } },
    );
    return row?.scanTry?.failures ?? 0;
  }
}
