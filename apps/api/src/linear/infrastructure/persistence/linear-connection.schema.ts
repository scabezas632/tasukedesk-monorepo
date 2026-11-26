import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const LINEAR_CONNECTIONS_COLLECTION = 'linear_connections';
/** ADR-0124 §1: one Linear connection per organization. */
export const LINEAR_CONNECTION_INDEX_KEY = { tenantId: 1 } as const;

/**
 * The Linear connection of an organization (ADR-0124 §1). A new collection: nothing existing changes shape. Both tokens are only ever SEALED values
 * (`linear:<organization>:access-token` / `:refresh-token`, ADR-0046 §4).
 */
export interface LinearConnectionDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  workspace: { id: string; name: string; urlKey: string };
  appActorId: string;
  /** Sealed: never the plaintext. */
  accessToken: string;
  /** Sealed: never the plaintext. */
  refreshToken: string;
  accessExpiresAt: Date;
  status: string;
  connectedBy: Binary | null;
  connectedAt: Date;
  revokedAt: Date | null;
}

export const LinearConnectionSchema = new Schema<LinearConnectionDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    workspace: { type: new Schema({ id: { type: String, required: true }, name: { type: String, required: true }, urlKey: { type: String, required: true } }, { _id: false }), required: true },
    appActorId: { type: String, required: true },
    accessToken: { type: String, required: true },
    refreshToken: { type: String, required: true },
    accessExpiresAt: { type: Date, required: true },
    status: { type: String, required: true },
    connectedBy: { type: Schema.Types.UUID, default: null },
    connectedAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
  },
  { collection: LINEAR_CONNECTIONS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);
// The organization's connection is read by its tenant: the unique index serves it and settles two first connections at once.
LinearConnectionSchema.index(LINEAR_CONNECTION_INDEX_KEY, { unique: true, name: 'linear_connections_one_per_tenant' });
