import { Attachment, AttachmentRetentionStart, AttachmentState, AttachmentUploaderType } from '../../src/ticketing/domain/attachment.js';
import type { AttachmentSnapshot, SettledScan } from '../../src/ticketing/domain/attachment.js';
import type { AttachmentRepository, ExpirableAttachments, ExpirableTotals } from '../../src/ticketing/domain/attachment.repository.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

const byUpload = (a: AttachmentSnapshot, b: AttachmentSnapshot): number => a.uploadedAt.getTime() - b.uploadedAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Same contract as the Mongo repository, in the tenant of the test context. */
export class InMemoryAttachmentRepository implements AttachmentRepository {
  private readonly rows = new TenantRows<AttachmentSnapshot>();
  private readonly scanTries = new Map<string, { readonly at: Date; readonly failures: number }>();

  add(attachment: Attachment): Promise<void> {
    const s = attachment.toSnapshot();
    if (this.rows.get(s.id) !== undefined) return Promise.reject(new Error(`Attachment ${s.id} exists`)); // a duplicate _id in Mongo
    this.rows.set(s.id, s);
    return Promise.resolve();
  }

  findById(attachmentId: string): Promise<Option<Attachment>> {
    const id = canonicalUuid(attachmentId);
    const row = id === undefined ? undefined : this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(Attachment.fromSnapshot(row)));
  }

  findByIds(attachmentIds: readonly string[]): Promise<readonly Attachment[]> {
    const ids = new Set(attachmentIds.flatMap((value) => canonicalUuid(value) ?? []));
    return Promise.resolve(this.rows.values().filter((row) => ids.has(row.id)).map((row) => Attachment.fromSnapshot(row)));
  }

  findByMessages(messageIds: readonly string[]): Promise<readonly Attachment[]> {
    const ids = new Set(messageIds.flatMap((value) => canonicalUuid(value) ?? []));
    return Promise.resolve(this.rows.values().filter((row) => row.messageId !== null && ids.has(row.messageId)).sort(byUpload).map((row) => Attachment.fromSnapshot(row)));
  }

  link(attachment: Attachment): Promise<boolean> {
    const s = attachment.toSnapshot();
    const row = this.rows.get(s.id);
    if (row === undefined || row.state !== AttachmentState.PENDING) return Promise.resolve(false);
    this.rows.set(s.id, { ...row, ticketId: s.ticketId, state: AttachmentState.LINKED, messageId: s.messageId, expiredAt: null, ...(s.customFieldId === undefined ? {} : { customFieldId: s.customFieldId }) });
    return Promise.resolve(true);
  }

  putInField(attachmentId: string, customFieldId: string): Promise<boolean> {
    const field = canonicalUuid(customFieldId); // as the Mongo repository does: any spelling of the field is the same field
    return Promise.resolve(field !== undefined && this.transition(attachmentId, (attachment) => attachment.putInField(field).isOk()));
  }

  takeOutOfField(attachmentId: string, customFieldId: string): Promise<boolean> {
    const field = canonicalUuid(customFieldId);
    return Promise.resolve(field !== undefined && this.transition(attachmentId, (attachment) => attachment.takeOutOfField(field).isOk()));
  }

  findInFields(ticketId: string): Promise<readonly Attachment[]> {
    const id = canonicalUuid(ticketId);
    return Promise.resolve(this.rows.values().filter((row) => id !== undefined && row.ticketId === id && row.customFieldId !== undefined).sort(byUpload).map((row) => Attachment.fromSnapshot(row)));
  }

  findWithoutMessage(ticketId: string): Promise<readonly Attachment[]> {
    const id = canonicalUuid(ticketId);
    const stored: readonly string[] = [AttachmentState.LINKED, AttachmentState.EXPIRING, AttachmentState.EXPIRED];
    return Promise.resolve(this.rows.values().filter((row) => id !== undefined && row.ticketId === id && row.messageId === null && stored.includes(row.state)).sort(byUpload).map((row) => Attachment.fromSnapshot(row)));
  }

  unlink(attachmentId: string, messageId: string): Promise<boolean> {
    const message = canonicalUuid(messageId);
    return Promise.resolve(message !== undefined && this.transition(attachmentId, (attachment) => attachment.unlinkFrom(message).isOk()));
  }

  findPurgeable(uploadedBefore: Date, limit: number): Promise<readonly Attachment[]> {
    const due = this.rows
      .values()
      .filter((row) => (row.state === AttachmentState.PENDING && row.uploadedAt.getTime() <= uploadedBefore.getTime()) || row.state === AttachmentState.DELETING)
      .sort(byUpload)
      .slice(0, limit);
    return Promise.resolve(due.map((row) => Attachment.fromSnapshot(row)));
  }

  claimForDeletion(attachmentId: string): Promise<boolean> {
    const id = canonicalUuid(attachmentId);
    const row = id === undefined ? undefined : this.rows.get(id);
    if (row === undefined || (row.state !== AttachmentState.PENDING && row.state !== AttachmentState.DELETING)) return Promise.resolve(false);
    this.rows.set(row.id, { ...row, state: AttachmentState.DELETING });
    return Promise.resolve(true);
  }

  remove(attachmentId: string): Promise<void> {
    const id = canonicalUuid(attachmentId);
    if (id !== undefined) this.rows.delete(id);
    return Promise.resolve();
  }

  countPendingOfContact(contactId: string): Promise<number> {
    const id = canonicalUuid(contactId);
    return Promise.resolve(this.rows.values().filter((row) => row.state === AttachmentState.PENDING && row.uploaderType === AttachmentUploaderType.CONTACT && row.uploadedBy === id).length);
  }

  oldestPendingUploadedAt(): Promise<Option<Date>> {
    const oldest = this.rows.values().filter((row) => row.state === AttachmentState.PENDING).sort(byUpload)[0];
    return Promise.resolve(oldest === undefined ? None : Some(oldest.uploadedAt));
  }

  findExpirable(query: ExpirableAttachments, limit: number): Promise<readonly Attachment[]> {
    return Promise.resolve(this.expirable(query).slice(0, limit).map((row) => Attachment.fromSnapshot(row)));
  }

  countExpirable(query: ExpirableAttachments): Promise<ExpirableTotals> {
    const rows = this.expirable(query);
    return Promise.resolve({ count: rows.length, bytes: rows.reduce((sum, row) => sum + row.size, 0) });
  }

  findExpiring(limit: number): Promise<readonly Attachment[]> {
    const rows = this.rows.values().filter((row) => row.state === AttachmentState.EXPIRING).sort(byUpload);
    return Promise.resolve(rows.slice(0, limit).map((row) => Attachment.fromSnapshot(row)));
  }

  claimForExpiry(attachmentId: string): Promise<boolean> {
    return Promise.resolve(this.transition(attachmentId, (attachment) => attachment.claimForExpiry().isOk()));
  }

  releaseExpiryClaim(attachmentId: string): Promise<boolean> {
    return Promise.resolve(this.transition(attachmentId, (attachment) => attachment.releaseExpiryClaim().isOk()));
  }

  markExpired(attachmentId: string, now: Date): Promise<boolean> {
    return Promise.resolve(this.transition(attachmentId, (attachment) => attachment.expire(now).isOk()));
  }

  finishCopy(attachmentId: string): Promise<boolean> {
    return Promise.resolve(this.transition(attachmentId, (attachment) => attachment.finishCopy().isOk()));
  }

  markCopyLost(attachmentId: string, now: Date): Promise<boolean> {
    return Promise.resolve(this.transition(attachmentId, (attachment) => attachment.loseCopy(now).isOk()));
  }

  findHeldByScan(limit: number): Promise<readonly Attachment[]> {
    const lastTry = (row: AttachmentSnapshot): number => this.scanTries.get(row.id)?.at.getTime() ?? Number.NEGATIVE_INFINITY;
    const held = this.rows.values().sort(byUpload).sort((a, b) => (lastTry(a) === lastTry(b) ? 0 : lastTry(a) - lastTry(b))).map((row) => Attachment.fromSnapshot(row)).filter((attachment) => attachment.isHeldByScan);
    return Promise.resolve(held.slice(0, limit));
  }

  settleScan(attachmentId: string, scanStatus: SettledScan): Promise<boolean> {
    return Promise.resolve(this.transition(attachmentId, (attachment) => attachment.settleScan(scanStatus).isOk()));
  }

  noteScanTry(attachmentId: string, at: Date, failed: boolean): Promise<number> {
    if (!this.transition(attachmentId, (attachment) => attachment.isHeldByScan)) return Promise.resolve(0);
    const id = canonicalUuid(attachmentId) as string;
    const failures = (this.scanTries.get(id)?.failures ?? 0) + (failed ? 1 : 0);
    this.scanTries.set(id, { at: new Date(at), failures });
    return Promise.resolve(failures);
  }

  /** A conditional update: the domain decides whether the row's state allows it, as Mongo's filter on `state` does. */
  private transition(attachmentId: string, change: (attachment: Attachment) => boolean): boolean {
    const id = canonicalUuid(attachmentId);
    const row = id === undefined ? undefined : this.rows.get(id);
    if (row === undefined) return false;
    const attachment = Attachment.fromSnapshot(row);
    if (!change(attachment)) return false;
    this.rows.set(row.id, attachment.toSnapshot());
    return true;
  }

  private expirable(query: ExpirableAttachments): AttachmentSnapshot[] {
    const resolved = query.mode === AttachmentRetentionStart.TICKET_RESOLVED;
    const named = new Set((resolved ? query.ticketIds : query.except).flatMap((value) => canonicalUuid(value) ?? []));
    const isNamed = (row: AttachmentSnapshot): boolean => row.ticketId !== null && named.has(row.ticketId);
    return this.rows
      .values()
      .filter((row) => row.state === AttachmentState.LINKED)
      .filter((row) => (query.mode === AttachmentRetentionStart.TICKET_RESOLVED ? isNamed(row) : row.uploadedAt.getTime() < query.uploadedBefore.getTime() && !isNamed(row)))
      .sort(byUpload);
  }

  /** The rows as stored, for assertions. */
  snapshots(): AttachmentSnapshot[] {
    return this.rows.values();
  }
}
