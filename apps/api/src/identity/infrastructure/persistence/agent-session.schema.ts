import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const AGENT_SESSIONS_COLLECTION = 'agent_sessions';

/** How long a session document outlives its absolute expiry before the TTL index removes it: long enough to look at a reported incident, short enough not to grow forever. */
export const AGENT_SESSION_RETENTION_DAYS = 7;

export interface AgentSessionDoc extends VersionedDoc {
  /** ADR-0030: the tenant of the agent, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  agentId: Binary;
  provider: string;
  /** The subject at the provider: opaque, possibly personal, and kept only here (never in an event or a log). */
  subject: string;
  createdAt: Date;
  absoluteExpiresAt: Date;
  idleExpiresAt: Date;
  /** SHA-256 hex of the current refresh token. Never the token. */
  tokenHash: string;
  /** SHA-256 hex of the tokens this session replaced, oldest first. */
  retiredHashes: string[];
  rotatedAt: Date | null;
  revokedAt: Date | null;
  revokedReason: string | null;
  /** When the TTL index may remove the document: the absolute expiry plus the retention. Derived on every save. */
  purgeAt: Date;
}

export const AgentSessionSchema = new Schema<AgentSessionDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    agentId: { type: Schema.Types.UUID, required: true },
    provider: { type: String, required: true },
    subject: { type: String, required: true },
    createdAt: { type: Date, required: true },
    absoluteExpiresAt: { type: Date, required: true },
    idleExpiresAt: { type: Date, required: true },
    tokenHash: { type: String, required: true },
    retiredHashes: { type: [String], required: true },
    rotatedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    revokedReason: { type: String, default: null },
    purgeAt: { type: Date, required: true },
  },
  { collection: AGENT_SESSIONS_COLLECTION, versionKey: false, timestamps: false },
);

// Every index of a tenant-scoped collection starts with the tenant (ADR-0030), but the TTL one.
// The lookup of every refresh. Unique per tenant: a second session with the same current token would make a refresh ambiguous.
AgentSessionSchema.index({ tenantId: 1, tokenHash: 1 }, { unique: true });
// The same lookup for a token that was retired (reuse detection, the grace window, a logout with the previous token).
AgentSessionSchema.index({ tenantId: 1, retiredHashes: 1 });
// The open sessions of an agent, read when it is deactivated.
AgentSessionSchema.index({ tenantId: 1, agentId: 1, revokedAt: 1 });
// Retention: expired sessions are removed some days after their absolute expiry. A TTL index has a single field, so it cannot start with the tenant;
// it only deletes by time and serves no query.
AgentSessionSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
