import { Schema } from 'mongoose';
import { DIRECTORY_COLLECTIONS } from '../../../shared/infrastructure/directory/directory.schema.js';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

/** In the directory database (ADR-0030 §3): one name, shared with the directory's lookup of the tenant of a refresh token. */
export const AGENT_SESSIONS_COLLECTION = DIRECTORY_COLLECTIONS.agentSessions;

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
  /** ADR-0102 §2.7: the https picture of a trusted sign-in. Optional: absent on sessions stored before it. Never logged. */
  pictureUrl?: string | null;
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
    pictureUrl: { type: String, required: false },
    purgeAt: { type: Date, required: true },
  },
  { collection: AGENT_SESSIONS_COLLECTION, versionKey: false, timestamps: false },
);

// The sessions live in the directory database (ADR-0030 §3): a refresh or a logout brings only its token, so the tenant of the session is found by
// the hash of the token BEFORE any tenant is known (`TenantResolver.stampFromSessionToken`), and the repository then reads it through the tenant chokepoint.
// So the lookups by hash are installation-wide. Unique: hashes of 256-bit secrets do not repeat, and a second session with the same current token
// (in any tenant) would make a refresh ambiguous.
AgentSessionSchema.index({ tokenHash: 1 }, { unique: true });
// The same lookup for a token that was retired (reuse detection, the grace window, a logout with the previous token).
AgentSessionSchema.index({ retiredHashes: 1 });
// The open sessions of an agent, read when it is deactivated.
AgentSessionSchema.index({ tenantId: 1, agentId: 1, revokedAt: 1 });
// The open sessions opened through a provider, read when the provider is disabled or deleted (ADR-0046 §12).
AgentSessionSchema.index({ tenantId: 1, provider: 1, revokedAt: 1 });
// Retention: expired sessions are removed some days after their absolute expiry. A TTL index has a single field; it only deletes by time.
AgentSessionSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
