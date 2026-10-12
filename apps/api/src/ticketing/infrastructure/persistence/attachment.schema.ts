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
  ticketId: Binary;
  /** `null` while pending. */
  messageId: Binary | null;
  /** `PENDING`, `LINKED` or `DELETING`: the one field a link and the cleanup race on (conditional updates). */
  state: string;
  uploadedBy: Binary;
  /** ADR-0048 §6: made by Tasuke from an e-mail, agents only. Absent on every other file. */
  derived?: boolean;
  uploadedAt: Date;
  /** The detected type (`png`, `pdf`, `docx`...), never the one the browser declared. */
  type: string;
  size: number;
  sha256: string;
  scanStatus: string;
  pii: { filename: string };
}

export const AttachmentSchema = new Schema<AttachmentDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: Schema.Types.UUID, required: true },
    messageId: { type: Schema.Types.UUID, required: false, default: null },
    state: { type: String, required: true },
    uploadedBy: { type: Schema.Types.UUID, required: true },
    derived: { type: Boolean, required: false, default: undefined },
    uploadedAt: { type: Date, required: true },
    type: { type: String, required: true },
    size: { type: Number, required: true },
    sha256: { type: String, required: true },
    scanStatus: { type: String, required: true },
    pii: { type: new Schema<AttachmentDoc['pii']>({ filename: { type: String, required: true } }, { _id: false }), required: true },
  },
  { collection: ATTACHMENTS_COLLECTION, versionKey: false, timestamps: false },
);

// The files of the messages of a thread, in the order they were uploaded; and the cleanup's pending uploads, oldest first. Both start with the tenant (ADR-0030).
AttachmentSchema.index({ tenantId: 1, messageId: 1, uploadedAt: 1, _id: 1 });
AttachmentSchema.index({ tenantId: 1, state: 1, uploadedAt: 1 });
