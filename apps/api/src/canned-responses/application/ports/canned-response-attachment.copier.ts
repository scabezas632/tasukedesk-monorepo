import type { ScanStatus } from '../../../shared/kernel/attachment-file.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';

/** One of a quick reply's own files to copy into a ticket: its id (its bytes' key in the attachment store) and the facts the copy takes. */
export interface CannedResponseFileToCopy {
  readonly id: string;
  /** PERSONAL DATA: only for the copy's row. */
  readonly filename: string;
  readonly type: string;
  readonly size: number;
  readonly sha256: string;
  readonly scanStatus: ScanStatus;
}

/** Why a file was not copied by ticketing: the caller may not upload on the ticket, or the file cannot be copied now (its bytes are gone, its type is unknown). */
export type CannedResponseCopyRefusal = 'UPLOAD_NOT_ALLOWED' | 'NOT_AVAILABLE';

/** What became of one file: copied into a pending upload of the ticket (its new id), or not, and why. In the order asked. */
export type CannedResponseFileCopy =
  | { readonly fileId: string; readonly copied: true; readonly attachmentId: string }
  | { readonly fileId: string; readonly copied: false; readonly reason: CannedResponseCopyRefusal };

/**
 * What canned-responses asks of ticketing to insert a quick reply's files in a composer (ADR-0080 §7): each file becomes a PENDING upload of the ticket, tied to
 * the agent who inserts it, with the same bytes and scan result (ADR-0049 §1), which the note or the reply links in its own transaction; a copy nobody links is
 * deleted after a day. Only whoever may upload on the ticket gets copies. Ticketing implements it.
 */
export interface CannedResponseAttachmentCopier {
  copyIntoTicket(actor: ActorRef, ticketId: string, files: readonly CannedResponseFileToCopy[]): Promise<readonly CannedResponseFileCopy[]>;
}
