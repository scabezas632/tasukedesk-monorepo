import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const ATTACHMENTS_COLLECTION = 'attachments';

/**
 * What each file of a message is (ADR-0049 §1); the bytes live in the `AttachmentStore`. RETENTION (Ley 21.719, ADR-0021): the name a person gave the file
 * is the only personal field and lives under `pii`, where the Phase 4 anonymizer clears it with the message's body (ADR-0049 §8).
 */
export interface AttachmentDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  /** `null` only for a contact's upload while it is pending (ADR-0111 §1): the ticket is fixed when its message links it. */
  ticketId: Binary | null;
  /** `null` while pending. */
  messageId: Binary | null;
  /** `PENDING`, `LINKED`, `DELETING`, `EXPIRING`, `EXPIRED` or `COPYING` (ADR-0095 §4): the one field a link, the cleanup, the expiry and a move's copy race on (conditional updates). */
  state: string;
  uploadedBy: Binary;
  /** ADR-0111 §1: `CONTACT` for a customer's upload from the widget. Absent on every other file (an agent's): no migration. */
  uploaderType?: string;
  /** ADR-0111 §1: the product of the customer's token, on a contact's upload. Absent on every other file. */
  productId?: Binary;
  /** ADR-0116 §9: the group of the customer's widget, on a contact's upload through a group's widget (instead of `productId`). Absent on every other file: no migration. */
  groupId?: Binary;
  /**
   * ADR-0143 §3: the `FILE` custom field the file is in now (a file is in one field at most). Absent on every other file: no migration (§13). `messageId` stays
   * `null` for a file the customer gave a field after opening the ticket.
   */
  customFieldId?: Binary;
  /** ADR-0048 §6: made by Tasuke from an e-mail, agents only. Absent on every other file. */
  derived?: boolean;
  uploadedAt: Date;
  /** The detected type (`png`, `pdf`, `docx`...), never the one the browser declared. */
  type: string;
  size: number;
  /** Absent once `EXPIRED` (ADR-0072 §8): it identifies the content. */
  sha256?: string;
  scanStatus: string;
  /** ADR-0193 §3: when the scanner was last asked about a held file, and how many times it worked and did not finish with it. Absent on every other file. */
  scanTry?: { at: Date; failures: number };
  /** Absent once `EXPIRED` (ADR-0072 §8): the name goes with the bytes. */
  pii?: { filename: string };
  /** ADR-0072 §8: when its retention ran out and its bytes, its name and its SHA-256 were deleted. Absent on every other file. */
  expiredAt?: Date;
  /**
   * ADR-0109 §1: an imported file's id at its source (`zendesk:<id>`), kept once it expired. Not personal data. Absent on every other file and on the ones
   * imported before ADR-0109 (no migration).
   */
  externalId?: string;
}

export const AttachmentSchema = new Schema<AttachmentDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: Schema.Types.UUID, required: false, default: null },
    messageId: { type: Schema.Types.UUID, required: false, default: null },
    state: { type: String, required: true },
    uploadedBy: { type: Schema.Types.UUID, required: true },
    uploaderType: { type: String, required: false, default: undefined },
    productId: { type: Schema.Types.UUID, required: false, default: undefined },
    groupId: { type: Schema.Types.UUID, required: false, default: undefined },
    customFieldId: { type: Schema.Types.UUID, required: false, default: undefined },
    derived: { type: Boolean, required: false, default: undefined },
    uploadedAt: { type: Date, required: true },
    type: { type: String, required: true },
    size: { type: Number, required: true },
    sha256: { type: String, required: false },
    scanStatus: { type: String, required: true },
    scanTry: { type: new Schema<NonNullable<AttachmentDoc['scanTry']>>({ at: { type: Date, required: true }, failures: { type: Number, required: true } }, { _id: false }), required: false, default: undefined },
    pii: { type: new Schema<NonNullable<AttachmentDoc['pii']>>({ filename: { type: String, required: true } }, { _id: false }), required: false },
    expiredAt: { type: Date, required: false, default: undefined },
    externalId: { type: String, required: false, default: undefined },
  },
  { collection: ATTACHMENTS_COLLECTION, versionKey: false, timestamps: false },
);

// The files of the messages of a thread, in the order they were uploaded; and the cleanup's pending uploads, oldest first. Both start with the tenant (ADR-0030).
AttachmentSchema.index({ tenantId: 1, messageId: 1, uploadedAt: 1, _id: 1 });
AttachmentSchema.index({ tenantId: 1, state: 1, uploadedAt: 1 });
// ADR-0072 §7: the expiry reads the LINKED files of the tickets whose retention started, a page of tickets at a time.
AttachmentSchema.index({ tenantId: 1, state: 1, ticketId: 1 });
// ADR-0193 §3: the files waiting for the scanner, the one asked about longest ago first. Partial: none in an installation whose antivirus answers, or that has none.
AttachmentSchema.index({ tenantId: 1, scanStatus: 1, 'scanTry.at': 1, uploadedAt: 1, _id: 1 }, { partialFilterExpression: { scanStatus: 'PENDING' } });
