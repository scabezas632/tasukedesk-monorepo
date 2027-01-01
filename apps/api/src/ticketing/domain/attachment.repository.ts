import type { Option } from '../../shared/kernel/result.js';
import type { Attachment, AttachmentRetentionStart, SettledScan } from './attachment.js';

/**
 * ADR-0072 §7: which `LINKED` files have outlived their retention, by the mode that rules. `TICKET_RESOLVED`: the files of these tickets, whose retention
 * started before the cutoff (the caller reads them with `TicketRepository.findRetentionStartedBefore`, a page at a time); `UPLOADED`: the files uploaded
 * before the cutoff, whatever their ticket does.
 */
export type ExpirableAttachments =
  | { readonly mode: typeof AttachmentRetentionStart.TICKET_RESOLVED; readonly ticketIds: readonly string[] }
  | { readonly mode: typeof AttachmentRetentionStart.UPLOADED; readonly uploadedBefore: Date; /** The tickets whose files stay. */ readonly except: readonly string[] };

/** How many files an expiry would delete, and how many bytes they hold together (ADR-0072 §10: what the panel shows before anything is deleted). */
export interface ExpirableTotals {
  readonly count: number;
  readonly bytes: number;
}

/**
 * The `attachments` collection (ADR-0049 §1): what each file is, in the organization of the context. The bytes are the `AttachmentStore`'s. Any spelling of
 * a valid id finds a row; a value that is not an id finds nothing.
 */
export interface AttachmentRepository {
  /**
   * A new row: an upload, pending, outside any unit of work (the upload is its own step); a file received with its message; or the copy a move makes
   * (ADR-0095 §4), `COPYING` or already `EXPIRED`, in the move's unit of work.
   */
  add(attachment: Attachment): Promise<void>;
  findById(attachmentId: string): Promise<Option<Attachment>>;
  /** The rows of these ids that exist, in no particular order. */
  findByIds(attachmentIds: readonly string[]): Promise<readonly Attachment[]>;
  /** The files of these messages, in the order they were uploaded: what a view of the thread lists. */
  findByMessages(messageIds: readonly string[]): Promise<readonly Attachment[]>;
  /**
   * Links a pending upload to its message, in the unit of work that writes the message: a conditional update on `PENDING`, so a file joins one message
   * only, and never one the cleanup already claimed. A contact's upload given to a `FILE` field after sending (ADR-0143 §7) has a field and no message. False when it was no longer pending (the caller answers `ATTACHMENT_NOT_AVAILABLE` and rolls back).
   */
  link(attachment: Attachment): Promise<boolean>;
  /**
   * ADR-0143 §3: puts a `LINKED` file that is in no field in the `FILE` field `customFieldId`, in the unit of work that saves the ticket's value: a conditional
   * update, so a file is in one field at most and never one the expiry claimed. False when it was not (or the ids are not ids).
   */
  putInField(attachmentId: string, customFieldId: string): Promise<boolean>;
  /**
   * ADR-0143 §7: takes a file out of the field `customFieldId` it is in, conditional on that field: it stays a linked file of its ticket (and message). An
   * expired file leaves its field too. False when it was not in that field.
   */
  takeOutOfField(attachmentId: string, customFieldId: string): Promise<boolean>;
  /** ADR-0143 §5: the files in the `FILE` fields of the ticket now, oldest upload first: what the quota of the fields counts. */
  findInFields(ticketId: string): Promise<readonly Attachment[]>;
  /**
   * ADR-0143 §4: the linked files of the ticket that are in no message (the ones given to a field after opening, in a field or taken out of it, expired ones
   * too), oldest upload first: what the agents' view lists and the activity names. A pending upload is never one.
   */
  findWithoutMessage(ticketId: string): Promise<readonly Attachment[]>;
  /**
   * The undo (ADR-0087): `LINKED → PENDING` for a file of the cancelled reply `messageId`, in the unit of work that cancels it; `messageId` goes back to
   * `null`. A conditional update on `LINKED` and on that message: false when it was not (the expiry claimed it, or it is another message's).
   */
  unlink(attachmentId: string, messageId: string): Promise<boolean>;
  /**
   * What the cleanup deletes, oldest first, at most `limit`: uploads still pending that were uploaded at or before `uploadedBefore`, and any it claimed before
   * and did not finish (`DELETING`, a run that died).
   */
  findPurgeable(uploadedBefore: Date, limit: number): Promise<readonly Attachment[]>;
  /** `PENDING → DELETING`, conditional: false when a message linked it first. A `DELETING` row answers true (a run that died is finished). */
  claimForDeletion(attachmentId: string): Promise<boolean>;
  /** Removes the row once its bytes are gone. */
  remove(attachmentId: string): Promise<void>;
  /** ADR-0111 §3: how many uploads of this contact are still pending, whatever their product: the cap of what one contact may leave in the store. */
  countPendingOfContact(contactId: string): Promise<number>;
  /** When the oldest upload still pending was uploaded, for the next run of the cleanup. */
  oldestPendingUploadedAt(): Promise<Option<Date>>;
  /** ADR-0072 §7: up to `limit` `LINKED` files the query selects, oldest upload first. A ticket id that is not an id selects nothing. */
  findExpirable(query: ExpirableAttachments, limit: number): Promise<readonly Attachment[]>;
  /** ADR-0072 §10: how many files `findExpirable` would select with no limit, and their bytes. */
  countExpirable(query: ExpirableAttachments): Promise<ExpirableTotals>;
  /** ADR-0072 §7: up to `limit` files a run claimed and did not finish (`EXPIRING`, a run that died), oldest upload first: the next run finishes them. */
  findExpiring(limit: number): Promise<readonly Attachment[]>;
  /** `LINKED → EXPIRING`, conditional: false when it was not `LINKED` (another run claimed it first, or it is the cleanup's). */
  claimForExpiry(attachmentId: string): Promise<boolean>;
  /**
   * `EXPIRING → LINKED`, conditional (ADR-0072 §10): the claim given back when the policy saved now no longer makes the file due. False when it was not
   * `EXPIRING`.
   */
  releaseExpiryClaim(attachmentId: string): Promise<boolean>;
  /**
   * `EXPIRING → EXPIRED` once its bytes are gone, conditional: the name and the SHA-256 are removed from the row (ADR-0072 §8), and `expiredAt` is `now`.
   * False when it was not `EXPIRING`.
   */
  markExpired(attachmentId: string, now: Date): Promise<boolean>;
  /** ADR-0095 §4: `COPYING → LINKED` once its bytes are copied, conditional: false when it was not `COPYING` (done before, or lost). */
  finishCopy(attachmentId: string): Promise<boolean>;
  /**
   * ADR-0095 §4: `COPYING → EXPIRED` when its source has nothing left to copy, conditional: the name and the SHA-256 are removed (ADR-0072 §8), and
   * `expiredAt` is `now`. False when it was not `COPYING`.
   */
  markCopyLost(attachmentId: string, now: Date): Promise<boolean>;
  /**
   * ADR-0193 §3: up to `limit` files waiting for the scanner (`scanStatus` PENDING) whose bytes are in the store: the ones not tried yet first, then the one
   * tried longest ago (`noteScanTry`), and the oldest upload among equals. A file that never gets its answer so never holds up the others.
   */
  findHeldByScan(limit: number): Promise<readonly Attachment[]>;
  /** ADR-0193 §3: what the scanner says of a held file, conditional: false when it was not held (answered before, or the cleanup or the retention took it). */
  settleScan(attachmentId: string, scanStatus: SettledScan): Promise<boolean>;
  /**
   * ADR-0193 §3: a held file was tried at `at` and got no answer. `failed`: the scanner works and could not finish with this file. Answers how many times that
   * happened so far; 0 when the file was not held any more.
   */
  noteScanTry(attachmentId: string, at: Date, failed: boolean): Promise<number>;
}
