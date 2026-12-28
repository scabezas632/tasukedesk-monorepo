import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { PortalReturn } from '../../application/ports/portal-session.store.js';

export const PORTAL_RETURNS_COLLECTION = 'portal_returns';
export const PORTAL_SESSIONS_COLLECTION = 'portal_sessions';

/** What a product said of its customer, under the token that said it (ADR-0176 §4). The customer is there until the code is used, or for minutes at most. */
export interface PortalReturnDoc extends Omit<PortalReturn, 'tokenKey' | 'customer' | 'rememberedUntil'> {
  /** The token, so that of several returns with the same one, the store keeps one. */
  _id: string;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  customer?: PortalReturn['customer'];
  taken: boolean;
  /** When the token could no longer be presented again. */
  purgeAt: Date;
}

export const PortalReturnSchema = new Schema<PortalReturnDoc>(
  {
    _id: { type: String, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    codeHash: { type: String, required: true },
    domain: { type: String, required: true },
    nonce: { type: String, required: true },
    identity: { type: String, required: true },
    customer: {
      type: new Schema(
        {
          externalUserId: { type: String, required: true },
          email: { type: String, required: true },
          displayName: { type: String, required: true },
          companyName: { type: String },
          companyScope: { type: Boolean, required: true },
        },
        { _id: false },
      ),
    },
    taken: { type: Boolean, required: true },
    returnedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    purgeAt: { type: Date, required: true },
  },
  { collection: PORTAL_RETURNS_COLLECTION, versionKey: false, timestamps: false },
);
PortalReturnSchema.index({ tenantId: 1, codeHash: 1 }, { unique: true });
PortalReturnSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

/** Who is in a portal (ADR-0176 §5). */
export interface PortalSessionDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  /** SHA-256 hex of what the cookie holds. Never the value. */
  secretHash: string;
  domain: string;
  identity: string;
  ownerId: Binary;
  contactId: Binary;
  followsCompanyId: Binary | null;
  openedAt: Date;
  expiresAt: Date;
}

export const PortalSessionSchema = new Schema<PortalSessionDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    secretHash: { type: String, required: true },
    domain: { type: String, required: true },
    identity: { type: String, required: true },
    ownerId: { type: Schema.Types.UUID, required: true },
    contactId: { type: Schema.Types.UUID, required: true },
    followsCompanyId: { type: Schema.Types.UUID, default: null },
    openedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { collection: PORTAL_SESSIONS_COLLECTION, versionKey: false, timestamps: false },
);
PortalSessionSchema.index({ tenantId: 1, secretHash: 1 }, { unique: true });
PortalSessionSchema.index({ tenantId: 1, ownerId: 1 });
PortalSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
