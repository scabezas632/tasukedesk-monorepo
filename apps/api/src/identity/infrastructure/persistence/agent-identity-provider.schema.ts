import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const AGENT_IDENTITY_PROVIDERS_COLLECTION = 'agent_identity_providers';

/** An agent identity provider of an organization (ADR-0046). Configuration only: no secret (a BRIDGE has none) and nothing of a person. */
export interface AgentIdentityProviderDoc extends VersionedDoc {
  /** ADR-0030: the organization, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  slug: string;
  displayName: string;
  managedBy: string;
  kind: string;
  issuer: string;
  jwksUri: string;
  ssoUrl: string | null;
  requireJti: boolean;
  maxTokenAgeSeconds: number;
  enabled: boolean;
  /** Mirrors `deletedAt !== null`: a partial index can test a boolean, not a null. */
  deleted: boolean;
  /** Mirrors `holdsIssuer()` (not deleted, not retired by the environment): what the unique issuer index covers. */
  holdsIssuer: boolean;
  deletedAt: Date | null;
  createdAt: Date;
}

export const AgentIdentityProviderSchema = new Schema<AgentIdentityProviderDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    slug: { type: String, required: true },
    displayName: { type: String, required: true },
    managedBy: { type: String, required: true, enum: ['ENVIRONMENT', 'TENANT'] },
    kind: { type: String, required: true, enum: ['BRIDGE'] },
    issuer: { type: String, required: true },
    jwksUri: { type: String, required: true },
    ssoUrl: { type: String, default: null },
    requireJti: { type: Boolean, required: true },
    maxTokenAgeSeconds: { type: Number, required: true },
    enabled: { type: Boolean, required: true },
    deleted: { type: Boolean, required: true },
    holdsIssuer: { type: Boolean, required: true },
    deletedAt: { type: Date, default: null },
    createdAt: { type: Date, required: true },
  },
  { collection: AGENT_IDENTITY_PROVIDERS_COLLECTION, versionKey: false, timestamps: false },
);

// Every index of a tenant-scoped collection starts with the tenant (ADR-0030). The slug is the name agent identities are linked with: unique in the organization FOR EVER,
// deleted providers included (ADR-0046 §6), so an identity of a deleted provider can never be revived by a new one with its name. It also serves the reads of the tenant.
AgentIdentityProviderSchema.index({ tenantId: 1, slug: 1 }, { unique: true });
// One issuer per organization among the providers that hold one: the verification matches a token's `iss` with it (§7). A deleted provider frees it, and so does one
// the environment retired, so an entry renamed in AGENT_IDENTITY_PROVIDERS with the same issuer can take it at the next boot.
AgentIdentityProviderSchema.index({ tenantId: 1, issuer: 1 }, { unique: true, partialFilterExpression: { holdsIssuer: true } });
