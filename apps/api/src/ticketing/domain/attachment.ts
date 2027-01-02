import { isServableScan, ScanStatus } from '../../shared/kernel/attachment-file.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { FileCategory } from '../../shared/kernel/file-category.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { attachmentCategoryOf } from './attachment-category.js';
import { attachmentNameOfType, INLINE_ATTACHMENT_TYPES, MEDIA_TYPE_OF } from './attachment-type.js';
import type { AttachmentType } from './attachment-type.js';
import { cleanExternalId } from './ticket.js';
import { AttachmentNotAvailableError, AttachmentTooLargeError, InvalidAttachmentError, TooManyAttachmentsError } from './ticketing.errors.js';

export { SCAN_STATUSES, ScanStatus } from '../../shared/kernel/attachment-file.js';

/**
 * An upload is `PENDING` until the message that carries it is written (ADR-0049 §1), then `LINKED`. `DELETING`: the cleanup claimed a pending one. `EXPIRING`:
 * the expiry of the retention claimed a linked one (ADR-0072 §7); `EXPIRED`: its bytes, its name and its SHA-256 are gone for good (ADR-0072 §8).
 * `COPYING` (ADR-0095 §4): the copy of a file of a moved ticket, already on its copied message, whose bytes a scheduler task is still copying; then `LINKED`,
 * or `EXPIRED` when its source had nothing left to copy. A row before ADR-0095 is never `COPYING`: no migration.
 */
export const AttachmentState = { PENDING: 'PENDING', LINKED: 'LINKED', DELETING: 'DELETING', EXPIRING: 'EXPIRING', EXPIRED: 'EXPIRED', COPYING: 'COPYING' } as const;
export type AttachmentState = (typeof AttachmentState)[keyof typeof AttachmentState];

/**
 * ADR-0072 §6: since when the retention of a file counts. `TICKET_RESOLVED` (the default): since its ticket was resolved, closed or discarded
 * (`retentionStartsAt`); `UPLOADED`: since the file was uploaded, whatever its ticket does.
 */
export const AttachmentRetentionStart = { TICKET_RESOLVED: 'TICKET_RESOLVED', UPLOADED: 'UPLOADED' } as const;
export type AttachmentRetentionStart = (typeof AttachmentRetentionStart)[keyof typeof AttachmentRetentionStart];

const MIB = 1024 * 1024;

/** ADR-0049 §2: the installation's limits (environment), which a product cannot raise. */
export interface AttachmentLimitsConfig {
  /** One file. */
  readonly maxFileBytes: number;
  /** The files of a message that comes in (a customer's), together. */
  readonly maxInboundMessageBytes: number;
  /** The files of a reply that goes out, together: an e-mail of at most 25 MB once encoded in base64. */
  readonly maxOutboundMessageBytes: number;
  readonly maxFilesPerMessage: number;
  /** ADR-0162 §1: the files a customer sends in one message (an e-mail, the widget, the page of the missing fields), together, and so each of them. Unset, the limits above. */
  readonly maxCustomerBytes?: number;
  /** ADR-0143 §5: the files in the file fields of one ticket, all fields together; apart from the limits of a message. */
  readonly maxFieldFiles: number;
  /** ADR-0143 §5: the bytes of those files together. */
  readonly maxFieldBytes: number;
}

export const AttachmentLimits = {
  DEFAULTS: Object.freeze({ maxFileBytes: 10 * MIB, maxInboundMessageBytes: 25 * MIB, maxOutboundMessageBytes: 18 * MIB, maxFilesPerMessage: 10, maxFieldFiles: 10, maxFieldBytes: 25 * MIB }) as AttachmentLimitsConfig,
} as const;

/** ADR-0162 §1: the limits of the files a customer sends, by any channel. They may be over what an agent uploads or a reply carries. Never under the quota of the fields. */
export const customerLimitsOf = (limits: AttachmentLimitsConfig): AttachmentLimitsConfig =>
  limits.maxCustomerBytes === undefined ? limits : { ...limits, maxFileBytes: limits.maxCustomerBytes, maxInboundMessageBytes: limits.maxCustomerBytes, maxFieldBytes: Math.max(limits.maxFieldBytes, limits.maxCustomerBytes) };

/** How long an upload waits for its message before the cleanup deletes it (ADR-0049 §1). */
export const PENDING_ATTACHMENT_TTL_MS = 24 * 60 * 60 * 1000;

/** The longest file name kept, in characters. */
export const MAX_ATTACHMENT_NAME = 255;

/**
 * ADR-0111 §1: who uploaded a pending file. `AGENT`: an agent, on a ticket; `CONTACT`: a customer from the widget, for a message they are about to write. A row
 * without one (every row before ADR-0111) is an agent's.
 */
export const AttachmentUploaderType = { AGENT: 'AGENT', CONTACT: 'CONTACT' } as const;
export type AttachmentUploaderType = (typeof AttachmentUploaderType)[keyof typeof AttachmentUploaderType];

/** ADR-0193 §3: what a scanner answers about a held file: anything but "still at it". */
export type SettledScan = Exclude<ScanStatus, typeof ScanStatus.PENDING>;

/** What a file keeps in every state. */
/** ADR-0111 §1, ADR-0116 §9: a customer's upload, owned by the product of a product's widget or by the group of a group's widget. */
export type ContactUploadInput = {
  readonly id: string;
  readonly contactId: string;
  readonly filename: string;
  readonly type: AttachmentType;
  readonly size: number;
  readonly sha256: string;
  readonly scanStatus: ScanStatus;
  readonly uploadedAt: Date;
} & ({ readonly productId: string } | { readonly groupId: string });

/** ADR-0111 §1, ADR-0116 §9: whose a customer's upload is: the contact, through the product's widget or the group's. */
export type CustomerUploadOwner = { readonly contactId: string } & ({ readonly productId: string } | { readonly groupId: string });

/** ADR-0111 §2, ADR-0116 §9: the message a customer's upload joins: on its ticket, by its owner. */
export type CustomerMessageTarget = { readonly ticketId: string } & CustomerUploadOwner;

interface AttachmentFacts {
  readonly id: string;
  /** The ticket of its message. `null` only for a contact's upload while it is pending (ADR-0111 §1): it is fixed by the ticket that receives the message. */
  readonly ticketId: string | null;
  /** The agent (or the contact, `uploaderType: CONTACT`, or the sender of an e-mail) who uploaded it: the only one who may link it to a message. */
  readonly uploadedBy: string;
  /** ADR-0111 §1: `CONTACT` for a customer's upload from the widget. Absent for every other file (an agent's). */
  readonly uploaderType?: typeof AttachmentUploaderType.CONTACT;
  /** ADR-0111 §1: the product of the customer's token, for a contact's upload: it is linked only to a message in that product. Absent for every other file. */
  readonly productId?: string;
  /**
   * ADR-0116 §9: the group of the customer's widget, for a contact's upload through a group's widget, which names no product (the ticket the message lands on
   * picks it): it is linked only to a message the contact writes through that group. Absent for every other file, exactly when `productId` is present.
   */
  readonly groupId?: string;
  readonly uploadedAt: Date;
  readonly type: AttachmentType;
  readonly size: number;
  readonly scanStatus: ScanStatus;
  /** The message it belongs to once `LINKED`; `null` while pending. Its visibility is the message's (golden rule 2). */
  readonly messageId: string | null;
  /**
   * ADR-0143 §3: the `FILE` custom field the file is in NOW (a file is in one field at most): given when the customer opens the ticket with it, and taken
   * away when it leaves the field; it stays a linked file of the ticket. Absent for every other file (no migration, ADR-0143 §13); a copy never has it.
   */
  readonly customFieldId?: string;
  /**
   * Made by Tasuke from an e-mail (ADR-0048 §6, ADR-0049 §3): the original HTML or the whole text of a long body. For the agents only, served as text, never
   * to the customer. Absent (false) for every other file.
   */
  readonly derived?: boolean;
  /**
   * ADR-0109 §1: the id an imported file had in the help desk it came from, namespaced by it (`zendesk:<id>`, as an imported message keeps its comment's), so
   * a re-sync knows which files of a comment its message has. Kept once the file expired: its retention is never undone. Not personal data, but never logged
   * with the file's name. Absent for every other file, and for the files imported before ADR-0109.
   */
  readonly externalId?: string;
}

/** A file whose bytes are (or, while `EXPIRING`, may still be) in the store: it has its name and its SHA-256. */
export interface StoredAttachmentSnapshot extends AttachmentFacts {
  readonly state: Exclude<AttachmentState, typeof AttachmentState.EXPIRED>;
  /** PERSONAL DATA (a name may say who or what): stored under `pii`, never in an event, a log line or a span; it reaches an integration only as the linked name ADR-0070 allows (golden rule 7). */
  readonly filename: string;
  readonly sha256: string;
  readonly expiredAt: null;
}

/** ADR-0072 §8: what is left of a file whose retention ran out: its facts and when it expired; no bytes, no name (personal) and no SHA-256 (it identifies the content). */
export interface ExpiredAttachmentSnapshot extends AttachmentFacts {
  readonly state: typeof AttachmentState.EXPIRED;
  readonly filename: null;
  readonly sha256: null;
  readonly expiredAt: Date;
}

/** The name and the SHA-256 are `null` only when the file `EXPIRED`, which is exactly when `expiredAt` is set. */
export type AttachmentSnapshot = StoredAttachmentSnapshot | ExpiredAttachmentSnapshot;

const copied = (snapshot: AttachmentSnapshot): AttachmentSnapshot =>
  snapshot.state === AttachmentState.EXPIRED ? { ...snapshot, uploadedAt: new Date(snapshot.uploadedAt), expiredAt: new Date(snapshot.expiredAt) } : { ...snapshot, uploadedAt: new Date(snapshot.uploadedAt) };

/**
 * The name a person gave the file, as it is kept: the last segment of a path (a browser may send a whole one), trimmed, in NFC, without control characters.
 * `undefined` when nothing is left or it is too long.
 */
export function attachmentNameOf(raw: string): string | undefined {
  const base = raw.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is removed
  const name = base.replace(/[\u0000-\u001f\u007f]/g, '').normalize('NFC').trim();
  if (name === '' || name === '.' || name === '..' || [...name].length > MAX_ATTACHMENT_NAME) return undefined;
  return name;
}

/**
 * A file of a message (ADR-0049): its facts and its name; the bytes are the `AttachmentStore`'s. It is uploaded first, pending, by an agent on a ticket,
 * and the use case that writes the message links it in the message's own transaction. It never changes message, and a pending one nobody linked is deleted
 * after a day. Not an event source: the message it joins announces itself, and its size, type and id are what an event may carry, never its name.
 */
export class Attachment {
  private constructor(private state: AttachmentSnapshot) {}

  static upload(
    input: { id: string; ticketId: string; agentId: string; filename: string; type: AttachmentType; size: number; sha256: string; scanStatus: ScanStatus; uploadedAt: Date },
    limits: AttachmentLimitsConfig,
  ): Result<Attachment, InvalidAttachmentError | AttachmentTooLargeError> {
    if (!isCanonicalUuid(input.id) || !isCanonicalUuid(input.ticketId) || !isCanonicalUuid(input.agentId)) return Err(new InvalidAttachmentError('ID'));
    const cleaned = attachmentNameOf(input.filename);
    const filename = cleaned === undefined ? undefined : (attachmentNameOf(attachmentNameOfType(cleaned, input.type)) ?? cleaned); // ADR-0166 §1; one too long with its new extension keeps the old one
    if (filename === undefined) return Err(new InvalidAttachmentError('FILENAME'));
    if (!Number.isSafeInteger(input.size) || input.size <= 0) return Err(new InvalidAttachmentError('EMPTY'));
    if (input.size > limits.maxFileBytes) return Err(new AttachmentTooLargeError('FILE'));
    if (!/^[0-9a-f]{64}$/.test(input.sha256)) return Err(new InvalidAttachmentError('ID'));
    return Ok(
      new Attachment({
        id: input.id,
        ticketId: input.ticketId,
        uploadedBy: input.agentId,
        uploadedAt: new Date(input.uploadedAt),
        type: input.type,
        size: input.size,
        sha256: input.sha256,
        scanStatus: input.scanStatus,
        filename,
        state: AttachmentState.PENDING,
        messageId: null,
        expiredAt: null,
      }),
    );
  }

  /**
   * ADR-0111 §1: a customer uploads a file from the widget for a message they are about to write (a new ticket or a reply): stored PENDING, owned by the
   * contact and the product of their token, with no ticket until the message that carries it links it (a reply may land on a follow-up, ADR-0035 §2).
   */
  static uploadByContact(input: ContactUploadInput, limits: AttachmentLimitsConfig): Result<Attachment, InvalidAttachmentError | AttachmentTooLargeError> {
    const owner = 'groupId' in input ? { groupId: input.groupId } : { productId: input.productId };
    const ownerId = 'groupId' in owner ? owner.groupId : owner.productId;
    if (!isCanonicalUuid(ownerId)) return Err(new InvalidAttachmentError('ID'));
    // The ticket is fixed when it is linked: the id of the product (or of the group) only stands in for it in the checks of an upload.
    const { id, contactId, filename, type, size, sha256, scanStatus, uploadedAt } = input;
    const uploaded = Attachment.upload({ id, filename, type, size, sha256, scanStatus, uploadedAt, ticketId: ownerId, agentId: contactId }, customerLimitsOf(limits));
    if (uploaded.isErr()) return uploaded;
    const pending = uploaded.unwrap().state;
    if (pending.state === AttachmentState.EXPIRED) throw new Error('A new upload is never expired');
    return Ok(new Attachment({ ...pending, ticketId: null, uploaderType: AttachmentUploaderType.CONTACT, ...owner }));
  }

  /**
   * A file that came with a customer's e-mail (ADR-0048 §6), or with a comment an import brought (ADR-0078 §8): it joins its message as the message is
   * written, so it is `LINKED` at once; the contact is who sent it. `derived`: a file Tasuke made from the e-mail (agents only). `externalId`: an imported
   * file's id at its source (ADR-0109 §1), an id as a ticket keeps one. The per-file limit holds; the type was checked by the caller (a derived one is text).
   */
  static received(
    input: {
      id: string;
      ticketId: string;
      messageId: string;
      contactId: string;
      filename: string;
      type: AttachmentType;
      size: number;
      sha256: string;
      scanStatus: ScanStatus;
      receivedAt: Date;
      derived: boolean;
      externalId?: string | undefined;
    },
    limits: AttachmentLimitsConfig,
  ): Result<Attachment, InvalidAttachmentError | AttachmentTooLargeError> {
    const uploaded = Attachment.upload({ id: input.id, ticketId: input.ticketId, agentId: input.contactId, filename: input.filename, type: input.type, size: input.size, sha256: input.sha256, scanStatus: input.scanStatus, uploadedAt: input.receivedAt }, limits);
    if (uploaded.isErr()) return uploaded;
    if (!isCanonicalUuid(input.messageId)) return Err(new InvalidAttachmentError('ID'));
    const { externalId } = input;
    if (externalId !== undefined && cleanExternalId(externalId) !== externalId) return Err(new InvalidAttachmentError('ID'));
    const pending = uploaded.unwrap().state;
    if (pending.state === AttachmentState.EXPIRED) throw new Error('A new upload is never expired');
    return Ok(new Attachment({ ...pending, state: AttachmentState.LINKED, messageId: input.messageId, ...(input.derived ? { derived: true } : {}), ...(externalId === undefined ? {} : { externalId }) }));
  }

  /**
   * ADR-0095 §4: the file of the new ticket a move makes from `source`, a file of a message it copies, on the copy `messageId` of that message: its own id
   * and ticket, the facts of its source, `COPYING` until a scheduler task copies the bytes. Its `uploadedAt` is `copiedAt`, the move: in `UPLOADED` mode its
   * retention counts from the copy, as for any file a ticket gets (precedent ADR-0076 §4), by its own ticket (ADR-0072 §6). A source that expired gives a copy already expired; one that is still being copied (a ticket moved twice) a copy that
   * waits for it. Never a pending upload, which belongs to no message. The uploader type, the product and the import id are its source's, not the copy's.
   */
  static copyOf(
    source: Attachment,
    into: { readonly id: string; readonly ticketId: string; readonly messageId: string | null; readonly customFieldId?: string; readonly copiedAt: Date },
  ): Result<Attachment, InvalidAttachmentError | AttachmentNotAvailableError> {
    // ADR-0143 §9: a file of a FILE field is copied with no message (`messageId: null`) and into the destination's field `customFieldId`.
    if (!isCanonicalUuid(into.id) || !isCanonicalUuid(into.ticketId) || (into.messageId !== null && !isCanonicalUuid(into.messageId)) || (into.customFieldId !== undefined && !isCanonicalUuid(into.customFieldId))) return Err(new InvalidAttachmentError('ID'));
    const s = source.state;
    if (s.state === AttachmentState.PENDING || s.state === AttachmentState.DELETING) return Err(new AttachmentNotAvailableError());
    const placed = { ...s, id: into.id, ticketId: into.ticketId, messageId: into.messageId, uploadedAt: new Date(into.copiedAt) };
    delete placed.uploaderType;
    delete placed.productId;
    delete placed.groupId;
    delete placed.externalId;
    delete placed.customFieldId; // ADR-0143 §9: the move decides which field of the destination, if any, the copy is in
    if (into.customFieldId !== undefined) placed.customFieldId = into.customFieldId;
    return Ok(new Attachment(copied(placed.state === AttachmentState.EXPIRED ? placed : { ...placed, state: AttachmentState.COPYING })));
  }

  /** ADR-0143 §3: the `FILE` custom field the file is in now, if any. */
  get customFieldId(): string | undefined {
    return this.state.customFieldId;
  }

  /** ADR-0109 §1: the id this file had at the source an import brought it from (`zendesk:<id>`); `undefined` for any other file and the ones imported before. */
  get externalId(): string | undefined {
    return this.state.externalId;
  }

  static fromSnapshot(snapshot: AttachmentSnapshot): Attachment {
    return new Attachment(copied(snapshot));
  }

  get id(): string {
    return this.state.id;
  }

  get size(): number {
    return this.state.size;
  }

  get contentType(): string {
    return MEDIA_TYPE_OF[this.state.type];
  }

  /** ADR-0143 §2: its category, from the type detected by its content: what a `FILE` field's `accepts` is checked against. */
  get category(): FileCategory {
    return attachmentCategoryOf(this.state.type);
  }

  /** A raster image a markdown body may show inline (ADR-0087 §2): the kinds the mail programs that receive it draw. */
  get showsInline(): boolean {
    return INLINE_ATTACHMENT_TYPES.includes(this.state.type);
  }

  /** Made by Tasuke from an e-mail: agents only (ADR-0048 §6). */
  get isDerived(): boolean {
    return this.state.derived === true;
  }

  /** ADR-0072 §8: its retention ran out; its bytes, its name and its SHA-256 are gone. */
  get isExpired(): boolean {
    return this.state.state === AttachmentState.EXPIRED;
  }

  /** Who uploaded it (ADR-0111 §1): a row without a type is an agent's. */
  get uploaderType(): AttachmentUploaderType {
    return this.state.uploaderType ?? AttachmentUploaderType.AGENT;
  }

  /** Whether its bytes may be served or sent (ADR-0049 §5): not while a scanner is still at it, never when it found something, not before they are copied. */
  get isAvailable(): boolean {
    return this.state.state !== AttachmentState.COPYING && isServableScan(this.state.scanStatus);
  }

  /** ADR-0095 §4: the copy of a file of a moved ticket whose bytes are not copied yet (the panel shows it as «copiando»). */
  get isCopying(): boolean {
    return this.state.state === AttachmentState.COPYING;
  }

  /**
   * Joins the message `messageId` that `agentId` writes on `ticketId`: only a pending upload of that agent, on that ticket, whose bytes may be sent. Anything
   * else is "not available", one answer for all, so that nobody learns what another agent uploaded.
   */
  linkTo(messageId: string, by: { readonly ticketId: string; readonly agentId: string }): Result<void, AttachmentNotAvailableError> {
    const s = this.state;
    if (s.state !== AttachmentState.PENDING || this.uploaderType !== AttachmentUploaderType.AGENT || s.ticketId !== by.ticketId || s.uploadedBy !== by.agentId || !this.isAvailable) {
      return Err(new AttachmentNotAvailableError());
    }
    this.state = { ...s, state: AttachmentState.LINKED, messageId };
    return Ok(undefined);
  }

  /**
   * ADR-0111 §2: joins the message `messageId` that the contact `contactId` writes, in the product `productId`, on the ticket `ticketId` that receives it (which
   * the file keeps from now on). Only a pending upload of that contact in that product; anything else is "not available", one answer for all, so that nobody
   * learns whose the file is. Whatever the scanner says, or has yet to say: the message never waits for its file, nor is lost for it (ADR-0194 §2), and
   * `isAvailable` keeps its bytes back. With `customFieldId` (ADR-0143 §6), the file is also in that `FILE` field of the ticket.
   */
  linkToCustomerMessage(messageId: string, by: CustomerMessageTarget, customFieldId?: string): Result<void, AttachmentNotAvailableError> {
    const s = this.state;
    const sameWidget = 'groupId' in by ? s.groupId !== undefined && s.groupId === by.groupId : s.productId !== undefined && s.productId === by.productId;
    if (s.state !== AttachmentState.PENDING || this.uploaderType !== AttachmentUploaderType.CONTACT || s.uploadedBy !== by.contactId || !sameWidget) {
      return Err(new AttachmentNotAvailableError());
    }
    this.state = { ...s, ticketId: by.ticketId, state: AttachmentState.LINKED, messageId, ...(customFieldId === undefined ? {} : { customFieldId }) };
    return Ok(undefined);
  }

  /**
   * ADR-0143 §7: a customer gives a pending upload of theirs to a `FILE` field of their ticket `by.ticketId` after it was sent: tied to the ticket and the
   * field, with no message (so no reply, no reopening). The same rules as `linkToCustomerMessage`: that contact, that product or group; anything else
   * is "not available", one answer for all.
   */
  linkToCustomerField(customFieldId: string, by: CustomerMessageTarget): Result<void, AttachmentNotAvailableError> {
    const s = this.state;
    const sameWidget = 'groupId' in by ? s.groupId !== undefined && s.groupId === by.groupId : s.productId !== undefined && s.productId === by.productId;
    if (s.state !== AttachmentState.PENDING || this.uploaderType !== AttachmentUploaderType.CONTACT || s.uploadedBy !== by.contactId || !sameWidget || !isCanonicalUuid(customFieldId)) {
      return Err(new AttachmentNotAvailableError());
    }
    this.state = { ...s, ticketId: by.ticketId, state: AttachmentState.LINKED, messageId: null, customFieldId };
    return Ok(undefined);
  }

  /**
   * ADR-0143 §3: the file is now in the `FILE` field `customFieldId` of its ticket. Only a linked file that is in no field: one in a field already, a pending
   * upload, a file the expiry has (or has taken) and a copy still copying are "not available", one answer for all.
   */
  putInField(customFieldId: string): Result<void, AttachmentNotAvailableError | InvalidAttachmentError> {
    if (!isCanonicalUuid(customFieldId)) return Err(new InvalidAttachmentError('ID'));
    const s = this.state;
    if (s.state !== AttachmentState.LINKED || s.customFieldId !== undefined) return Err(new AttachmentNotAvailableError());
    this.state = { ...s, customFieldId };
    return Ok(undefined);
  }

  /**
   * ADR-0143 §7: the file leaves the field `customFieldId`: only the field it is in. It stays a linked file of its ticket (and of its message, if it has
   * one); an expired file leaves its field too, since the retention keeps its facts.
   */
  takeOutOfField(customFieldId: string): Result<void, AttachmentNotAvailableError> {
    const s = this.state;
    if (s.customFieldId === undefined || s.customFieldId !== customFieldId) return Err(new AttachmentNotAvailableError());
    const rest = { ...s };
    delete rest.customFieldId;
    this.state = rest;
    return Ok(undefined);
  }

  /**
   * The undo (ADR-0008, ADR-0087): `LINKED → PENDING` for a file of the reply `messageId` its author cancelled, so that the author may send it again with the
   * edited text. Only a file linked to that message: any other is "not available". The purge's clock is still the upload's (ADR-0049 §1): a reply leaves
   * within its undo window, so a file given back has the rest of the day an upload has.
   */
  unlinkFrom(messageId: string): Result<void, AttachmentNotAvailableError> {
    const s = this.state;
    if (s.state !== AttachmentState.LINKED || s.messageId !== messageId) return Err(new AttachmentNotAvailableError());
    this.state = { ...s, state: AttachmentState.PENDING, messageId: null };
    return Ok(undefined);
  }

  /** ADR-0072 §7: `LINKED → EXPIRING`, the expiry's claim before it deletes the bytes. Any other state is "not available": the cleanup's, or already taken. */
  claimForExpiry(): Result<void, AttachmentNotAvailableError> {
    const s = this.state;
    if (s.state !== AttachmentState.LINKED) return Err(new AttachmentNotAvailableError());
    this.state = { ...s, state: AttachmentState.EXPIRING };
    return Ok(undefined);
  }

  /**
   * ADR-0072 §10: `EXPIRING → LINKED`, the claim given back when the policy saved now no longer makes the file due (the period was lengthened, the mode
   * changed, its ticket was reopened). Only a claimed file: an expired one's bytes are gone.
   */
  releaseExpiryClaim(): Result<void, AttachmentNotAvailableError> {
    const s = this.state;
    if (s.state !== AttachmentState.EXPIRING) return Err(new AttachmentNotAvailableError());
    this.state = { ...s, state: AttachmentState.LINKED };
    return Ok(undefined);
  }

  /** ADR-0072 §8: `EXPIRING → EXPIRED` once the bytes are gone: the name and the SHA-256 go with them, and `now` is kept as `expiredAt`. Only a claimed file. */
  expire(now: Date): Result<void, AttachmentNotAvailableError> {
    const s = this.state;
    if (s.state !== AttachmentState.EXPIRING) return Err(new AttachmentNotAvailableError());
    this.state = { ...s, state: AttachmentState.EXPIRED, filename: null, sha256: null, expiredAt: new Date(now) };
    return Ok(undefined);
  }

  /** ADR-0095 §4: `COPYING → LINKED` once its bytes are copied. Any other state is "not available": done before, or lost. */
  finishCopy(): Result<void, AttachmentNotAvailableError> {
    const s = this.state;
    if (s.state !== AttachmentState.COPYING) return Err(new AttachmentNotAvailableError());
    this.state = { ...s, state: AttachmentState.LINKED };
    return Ok(undefined);
  }

  /**
   * ADR-0095 §4: `COPYING → EXPIRED` when its source has nothing left to copy (its retention ran out meanwhile, or its bytes are gone): the copy is what an
   * expired file is (ADR-0072 §8), with `now` as `expiredAt`. Only a copy still copying.
   */
  loseCopy(now: Date): Result<void, AttachmentNotAvailableError> {
    const s = this.state;
    if (s.state !== AttachmentState.COPYING) return Err(new AttachmentNotAvailableError());
    this.state = { ...s, state: AttachmentState.EXPIRED, filename: null, sha256: null, expiredAt: new Date(now) };
    return Ok(undefined);
  }

  /** ADR-0193 §3: held until the scanner answers, with its bytes in the store: not while they are copied, nor once the cleanup or the retention took the file. */
  get isHeldByScan(): boolean {
    const { state, scanStatus } = this.state;
    return scanStatus === ScanStatus.PENDING && (state === AttachmentState.PENDING || state === AttachmentState.LINKED);
  }

  /** ADR-0193 §3: keeps what the scanner says of a held file. Any other file is "not available": it has its answer, or its bytes are going. */
  settleScan(scanStatus: SettledScan): Result<void, AttachmentNotAvailableError> {
    if (!this.isHeldByScan) return Err(new AttachmentNotAvailableError());
    this.state = { ...this.state, scanStatus };
    return Ok(undefined);
  }

  toSnapshot(): AttachmentSnapshot {
    return copied(this.state);
  }
}

/**
 * What a message may carry together (ADR-0049 §2): at most `maxFilesPerMessage` files, each once, and at most the total of its direction (a reply that goes
 * out: 18 MB; anything else: the inbound total). `alsoBytes`: what leaves with the files without being one (the images of a reply's signature, ADR-0087 §7).
 */
export function checkMessageAttachments(attachments: readonly Attachment[], direction: 'OUTBOUND' | 'INBOUND', limits: AttachmentLimitsConfig, alsoBytes = 0): Result<void, TooManyAttachmentsError | AttachmentTooLargeError> {
  if (attachments.length > limits.maxFilesPerMessage) return Err(new TooManyAttachmentsError());
  const total = attachments.reduce((sum, attachment) => sum + attachment.size, alsoBytes);
  const max = direction === 'OUTBOUND' ? limits.maxOutboundMessageBytes : limits.maxInboundMessageBytes;
  return total > max ? Err(new AttachmentTooLargeError('MESSAGE')) : Ok(undefined);
}

/**
 * ADR-0143 §5: what the `FILE` fields of one ticket may hold together, all of them: at most `maxFieldFiles` files and `maxFieldBytes` bytes. Apart from the limits
 * of a message, which keeps its own. What a customer may send fits, whoever changes the fields later (ADR-0162 §1). `attachments` are the files that ARE in the fields once the change is made (those already there and those it adds).
 */
export function checkFieldAttachments(attachments: readonly Attachment[], limits: AttachmentLimitsConfig): Result<void, TooManyAttachmentsError | AttachmentTooLargeError> {
  if (attachments.length > limits.maxFieldFiles) return Err(new TooManyAttachmentsError());
  return attachments.reduce((sum, attachment) => sum + attachment.size, 0) > customerLimitsOf(limits).maxFieldBytes ? Err(new AttachmentTooLargeError('FIELDS')) : Ok(undefined);
}

/** How many times the quota of the fields a customer may give a ticket in all. */
const GIVEN_FIELD_QUOTAS = 4;

/**
 * ADR-0163 §8: a file that leaves its field stays in the ticket, out of the quota above, so replacing over and over would store without end. `files` are all the ones
 * a customer gave the fields of the ticket after opening it, in a field or not any more, with those they add now. The files of messages are not among them.
 */
export function checkGivenFieldFiles(files: readonly { readonly size: number }[], limits: AttachmentLimitsConfig): Result<void, TooManyAttachmentsError | AttachmentTooLargeError> {
  if (files.length > limits.maxFieldFiles * GIVEN_FIELD_QUOTAS) return Err(new TooManyAttachmentsError());
  return files.reduce((sum, { size }) => sum + size, 0) > customerLimitsOf(limits).maxFieldBytes * GIVEN_FIELD_QUOTAS ? Err(new AttachmentTooLargeError('FIELDS')) : Ok(undefined);
}
