import { Attachment, AttachmentState } from '../../src/ticketing/domain/attachment.js';
import type { AttachmentSnapshot } from '../../src/ticketing/domain/attachment.js';
import type { AttachmentRepository } from '../../src/ticketing/domain/attachment.repository.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

const byUpload = (a: AttachmentSnapshot, b: AttachmentSnapshot): number => a.uploadedAt.getTime() - b.uploadedAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Same contract as the Mongo repository, in the tenant of the test context. */
export class InMemoryAttachmentRepository implements AttachmentRepository {
  private readonly rows = new TenantRows<AttachmentSnapshot>();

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
    this.rows.set(s.id, { ...row, state: AttachmentState.LINKED, messageId: s.messageId });
    return Promise.resolve(true);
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
    if (row === undefined || row.state === AttachmentState.LINKED) return Promise.resolve(false);
    this.rows.set(row.id, { ...row, state: AttachmentState.DELETING });
    return Promise.resolve(true);
  }

  remove(attachmentId: string): Promise<void> {
    const id = canonicalUuid(attachmentId);
    if (id !== undefined) this.rows.delete(id);
    return Promise.resolve();
  }

  oldestPendingUploadedAt(): Promise<Option<Date>> {
    const oldest = this.rows.values().filter((row) => row.state === AttachmentState.PENDING).sort(byUpload)[0];
    return Promise.resolve(oldest === undefined ? None : Some(oldest.uploadedAt));
  }

  /** The rows as stored, for assertions. */
  snapshots(): AttachmentSnapshot[] {
    return this.rows.values();
  }
}
