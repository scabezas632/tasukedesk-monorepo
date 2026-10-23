import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const CANNED_RESPONSE_ATTACHMENTS_COLLECTION = 'canned_response_attachments';

/**
 * One of a quick reply's own files (ADR-0080 §7); the bytes live in the `AttachmentStore` under its id, like a message's. A new collection: nothing existing
 * changes shape. RETENTION (ADR-0021): the name a person gave the file is the only personal field and lives under `pii`; the row goes with its reply.
 */
export interface CannedResponseAttachmentDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  cannedResponseId: Binary;
  /** The detected type (`png`, `pdf`...), never the one the browser declared. */
  type: string;
  size: number;
  sha256: string;
  scanStatus: string;
  uploadedBy: Binary;
  uploadedAt: Date;
  pii: { filename: string };
}

export const CannedResponseAttachmentSchema = new Schema<CannedResponseAttachmentDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    cannedResponseId: { type: Schema.Types.UUID, required: true },
    type: { type: String, required: true },
    size: { type: Number, required: true },
    sha256: { type: String, required: true },
    scanStatus: { type: String, required: true },
    uploadedBy: { type: Schema.Types.UUID, required: true },
    uploadedAt: { type: Date, required: true },
    pii: { type: new Schema<CannedResponseAttachmentDoc['pii']>({ filename: { type: String, required: true } }, { _id: false }), required: true },
  },
  { collection: CANNED_RESPONSE_ATTACHMENTS_COLLECTION, versionKey: false, timestamps: false },
);

// The files of the replies listed, in the order they were uploaded (UUIDv7). Starts with the tenant (ADR-0030).
CannedResponseAttachmentSchema.index({ tenantId: 1, cannedResponseId: 1, _id: 1 });
