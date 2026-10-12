import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const SUPPORT_MAILBOXES_COLLECTION = 'support_mailboxes';

/** A support mailbox of an organization (ADR-0048 §3). The refresh token is sealed (ADR-0046 §4): never readable without the installation's master key. */
export interface SupportMailboxDoc {
  _id: Binary;
  version: number;
  tenantId: Binary;
  address: string;
  aliases: string[];
  productId: Binary | null;
  /** Derived: `productId` is null. What the unique index of the default mailbox reads. */
  isDefault: boolean;
  plusAddressing: boolean;
  mode: string;
  status: string;
  refreshToken: string | null;
  connectedAt: Date | null;
  disconnectedAt: Date | null;
  disconnectReason: string | null;
  createdAt: Date;
}

export const SupportMailboxSchema = new Schema<SupportMailboxDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    address: { type: String, required: true },
    aliases: { type: [String], default: [] },
    productId: { type: Schema.Types.UUID, default: null },
    isDefault: { type: Boolean, required: true },
    plusAddressing: { type: Boolean, required: true },
    mode: { type: String, required: true, enum: ['ACTIVE', 'READ_ONLY'] },
    status: { type: String, required: true, enum: ['NOT_CONNECTED', 'CONNECTED', 'DISCONNECTED'] },
    refreshToken: { type: String, default: null },
    connectedAt: { type: Date, default: null },
    disconnectedAt: { type: Date, default: null },
    disconnectReason: { type: String, default: null, enum: [null, 'REVOKED', 'BY_ADMIN'] },
    createdAt: { type: Date, required: true },
  },
  { collection: SUPPORT_MAILBOXES_COLLECTION, versionKey: false, timestamps: false },
);

// ADR-0048 §3: a product has at most one mailbox; P8: an organization has at most one default mailbox. The list reads the tenant in creation order.
SupportMailboxSchema.index({ tenantId: 1, productId: 1 }, { unique: true, partialFilterExpression: { isDefault: false } });
SupportMailboxSchema.index({ tenantId: 1, isDefault: 1 }, { unique: true, partialFilterExpression: { isDefault: true } });
SupportMailboxSchema.index({ tenantId: 1, createdAt: 1, _id: 1 });
