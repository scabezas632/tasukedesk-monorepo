import type { Option } from '../../shared/kernel/result.js';
import type { Attachment } from './attachment.js';

/**
 * The `attachments` collection (ADR-0049 §1): what each file is, in the organization of the context. The bytes are the `AttachmentStore`'s. Any spelling of
 * a valid id finds a row; a value that is not an id finds nothing.
 */
export interface AttachmentRepository {
  /** A new upload, pending. Outside any unit of work: the upload is its own step. */
  add(attachment: Attachment): Promise<void>;
  findById(attachmentId: string): Promise<Option<Attachment>>;
  /** The rows of these ids that exist, in no particular order. */
  findByIds(attachmentIds: readonly string[]): Promise<readonly Attachment[]>;
  /** The files of these messages, in the order they were uploaded: what a view of the thread lists. */
  findByMessages(messageIds: readonly string[]): Promise<readonly Attachment[]>;
  /**
   * Links a pending upload to its message, in the unit of work that writes the message: a conditional update on `PENDING`, so a file joins one message
   * only, and never one the cleanup already claimed. False when it was no longer pending (the caller answers `ATTACHMENT_NOT_AVAILABLE` and rolls back).
   */
  link(attachment: Attachment): Promise<boolean>;
  /**
   * What the cleanup deletes, oldest first, at most `limit`: uploads still pending that were uploaded at or before `uploadedBefore`, and any it claimed before
   * and did not finish (`DELETING`, a run that died).
   */
  findPurgeable(uploadedBefore: Date, limit: number): Promise<readonly Attachment[]>;
  /** `PENDING → DELETING`, conditional: false when a message linked it first. A `DELETING` row answers true (a run that died is finished). */
  claimForDeletion(attachmentId: string): Promise<boolean>;
  /** Removes the row once its bytes are gone. */
  remove(attachmentId: string): Promise<void>;
  /** When the oldest upload still pending was uploaded, for the next run of the cleanup. */
  oldestPendingUploadedAt(): Promise<Option<Date>>;
}
