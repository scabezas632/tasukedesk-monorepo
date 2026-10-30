import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const SIGNATURE_ATTACHMENTS_COLLECTION = 'product_signature_attachments';

/**
 * One of the files of a product's signature (ADR-0087 §5); the bytes live in the `AttachmentStore` under its id, like a message's or a quick reply's. A new
 * collection: nothing existing changes shape. RETENTION (ADR-0021): the name a person gave the file is the only personal field and lives under `pii`. A file
 * the signature no longer has keeps its row (`detachedAt`) and its bytes, because replies stored with it still show it; its purge is pending.
 */
export interface SignatureAttachmentDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  /** The detected type (`png`, `jpeg`...), never the one the browser declared. */
  type: string;
  size: number;
  sha256: string;
  scanStatus: string;
  uploadedBy: Binary;
  uploadedAt: Date;
  detachedAt: Date | null;
  pii: { filename: string };
}

export const SignatureAttachmentSchema = new Schema<SignatureAttachmentDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    type: { type: String, required: true },
    size: { type: Number, required: true },
    sha256: { type: String, required: true },
    scanStatus: { type: String, required: true },
    uploadedBy: { type: Schema.Types.UUID, required: true },
    uploadedAt: { type: Date, required: true },
    detachedAt: { type: Date, required: false, default: null },
    pii: { type: new Schema<SignatureAttachmentDoc['pii']>({ filename: { type: String, required: true } }, { _id: false }), required: true },
  },
  { collection: SIGNATURE_ATTACHMENTS_COLLECTION, versionKey: false, timestamps: false },
);

// The files of a product's signature, in the order they were uploaded (UUIDv7). Starts with the tenant (ADR-0030).
SignatureAttachmentSchema.index({ tenantId: 1, productId: 1, _id: 1 });
