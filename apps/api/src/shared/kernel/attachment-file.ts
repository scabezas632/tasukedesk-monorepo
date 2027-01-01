import { DomainError } from './domain-error.js';

/**
 * What every stored file of an organization shares, whatever owns it: a message's attachment (ticketing, ADR-0049) or a quick reply's own file
 * (canned-responses, ADR-0080 §7). The bytes are the `AttachmentStore`'s, keyed by id; these are the facts and refusals both contexts speak.
 */

/**
 * ADR-0049 §5: what the scanner said. Without a scanner every file is `NOT_SCANNED` (the panel says so); `PENDING` and `INFECTED` are never served nor sent.
 * ADR-0193 §4: `UNSCANNABLE` is a file the scanner could not look into (a password, its own limits): it goes through, and the panel warns about it.
 */
export const ScanStatus = { NOT_SCANNED: 'NOT_SCANNED', PENDING: 'PENDING', CLEAN: 'CLEAN', INFECTED: 'INFECTED', UNSCANNABLE: 'UNSCANNABLE' } as const;
export type ScanStatus = (typeof ScanStatus)[keyof typeof ScanStatus];
export const SCAN_STATUSES: readonly ScanStatus[] = Object.freeze(Object.values(ScanStatus));

/** Whether bytes with this scan result may be served, sent or copied (ADR-0049 §5): not while a scanner is still at it, never when it found something. */
export const isServableScan = (status: ScanStatus): boolean => status !== ScanStatus.PENDING && status !== ScanStatus.INFECTED;

// Messages say what was refused, never the file's name (golden rule 7).

/** A file the model refuses: no name left once cleaned, no bytes, no file at all in the request, or an id that is not one. */
export class InvalidAttachmentError extends DomainError {
  readonly code = 'INVALID_ATTACHMENT';
  constructor(readonly reason: 'FILENAME' | 'EMPTY' | 'FILE_MISSING' | 'ID') {
    super(`Invalid attachment: ${reason}`);
  }
}

/** ADR-0049 §2: one file over the per-file limit, or the files of one message over the total of its direction. */
export class AttachmentTooLargeError extends DomainError {
  readonly code = 'ATTACHMENT_TOO_LARGE';
  /** `FIELDS` (ADR-0143 §5): the files of the `FILE` custom fields of a ticket together, apart from a message's. */
  constructor(readonly scope: 'FILE' | 'MESSAGE' | 'FIELDS') {
    super(
      scope === 'FILE'
        ? 'The file is larger than the installation allows'
        : scope === 'MESSAGE'
          ? 'The files of the message are larger together than the installation allows'
          : 'The files of the fields of the ticket are larger together than the installation allows',
    );
  }
}

/**
 * ADR-0049 §3: the content is not on the allowlist (`NOT_ALLOWED`), is something that runs or has macros, or is named as such (`DENIED`), or its name says
 * another type than its bytes (`MISMATCH`). ADR-0180 §3: `MACROS`, a type the installation takes only without macros, in a file that has them or whose password hides
 * whether it does. It is the only one the problem names (`reason`), because it is the one whoever sent the file can put right.
 */
export class AttachmentTypeNotAllowedError extends DomainError {
  readonly code = 'ATTACHMENT_TYPE_NOT_ALLOWED';
  constructor(readonly reason: 'NOT_ALLOWED' | 'DENIED' | 'MISMATCH' | 'MACROS') {
    super(`Attachment type not allowed: ${reason}`, reason === 'MACROS' ? { problemField: { field: 'file', reason } } : undefined);
  }
}

/**
 * ADR-0111 §3, ADR-0193 §2: the configured antivirus could not look at an upload (an error, a timeout), a customer's or an agent's. It fails closed and may be
 * retried: a file a configured scanner did not check is never kept as `NOT_SCANNED`.
 */
export class AttachmentScanUnavailableError extends DomainError {
  readonly code = 'ATTACHMENT_SCAN_UNAVAILABLE';
  constructor() {
    super('The attachment could not be scanned');
  }
}

/** ADR-0049 §2: more files than a message may carry. */
export class TooManyAttachmentsError extends DomainError {
  readonly code = 'TOO_MANY_ATTACHMENTS';
  constructor() {
    super('The message carries more files than the installation allows');
  }
}

/** A file that does not exist, or that whoever asks may not see: one answer for both (ADR-0049 §4). */
export class AttachmentNotFoundError extends DomainError {
  readonly code = 'ATTACHMENT_NOT_FOUND';
  constructor() {
    super('Attachment not found');
  }
}

/**
 * A file that cannot join this message (it is not a pending upload of this agent on this ticket, or another message took it), or that cannot be served,
 * sent or copied (the scanner is still at it, or found something: ADR-0049 §5).
 */
export class AttachmentNotAvailableError extends DomainError {
  readonly code = 'ATTACHMENT_NOT_AVAILABLE';
  constructor() {
    super('The attachment is not available');
  }
}

/**
 * ADR-0072 §8: a file whose retention ran out (or is running out), for whoever may read its message: its bytes and its name are gone. Whoever may not read the
 * message is told it was not found instead (nobody learns it exists). The message never carries the name. Also a product signature's file that its purge
 * deleted (ADR-0087 §5), for an agent of the product.
 */
export class AttachmentExpiredError extends DomainError {
  readonly code = 'ATTACHMENT_EXPIRED';
  constructor() {
    super('The attachment expired under the retention policy');
  }
}
