import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const PERSONAL_ACCESS_TOKENS_COLLECTION = 'personal_access_tokens';

export interface PersonalAccessTokenDoc extends VersionedDoc {
  /** ADR-0030: the tenant the token belongs to, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  /** The agent the token acts as. */
  agentId: Binary;
  name: string;
  prefix: string;
  /** SHA-256 hex of the secret. Never the plaintext, which exists only in the creation response. */
  secretHash: string;
  createdAt: Date;
  /** `null`: no expiry. */
  expiresAt: Date | null;
  /** Absent on insert (the schema defaults it to null): only `touchLastUsed` writes it. */
  lastUsedAt?: Date | null;
  revokedAt: Date | null;
}

export const PersonalAccessTokenSchema = new Schema<PersonalAccessTokenDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    agentId: { type: Schema.Types.UUID, required: true },
    name: { type: String, required: true },
    prefix: { type: String, required: true },
    secretHash: { type: String, required: true },
    createdAt: { type: Date, required: true },
    expiresAt: { type: Date, default: null },
    lastUsedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
  },
  { collection: PERSONAL_ACCESS_TOKENS_COLLECTION, versionKey: false, timestamps: false },
);

// Every index of a tenant-scoped collection starts with the tenant (ADR-0030). Names are fixed: the migration that builds them on every location of the organizations' data
// (`2026-12-02-001-personal-access-tokens`) creates the same keys under the same names.
// The lookup of every authenticated request. Unique per tenant: a second token with the same prefix would make authentication ambiguous.
PersonalAccessTokenSchema.index({ tenantId: 1, prefix: 1 }, { unique: true, name: 'personal_access_token_prefix' });
// The list of tokens (newest first by id, within the tenant) and the list of an agent's tokens, which also serves the count of its active ones and its deactivation.
PersonalAccessTokenSchema.index({ tenantId: 1, _id: -1 }, { name: 'personal_access_token_list' });
PersonalAccessTokenSchema.index({ tenantId: 1, agentId: 1, _id: -1 }, { name: 'personal_access_token_agent' });
