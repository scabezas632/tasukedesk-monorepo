import type { CannedResponseAttachment } from './canned-response-attachment.js';

/** The `canned_response_attachments` collection (ADR-0078 §7), in the organization of the context. Writes join the unit of work they are called in. */
export interface CannedResponseAttachmentRepository {
  add(file: CannedResponseAttachment): Promise<void>;
  /** The files of the replies named (any letter case), in the order of their ids (the order they were uploaded); values that are not ids name nothing. */
  listOf(cannedResponseIds: readonly string[]): Promise<CannedResponseAttachment[]>;
  /** Removes the rows named; ids that name nothing are ignored. The bytes are the caller's to delete, once the removal committed. */
  remove(ids: readonly string[]): Promise<void>;
}
