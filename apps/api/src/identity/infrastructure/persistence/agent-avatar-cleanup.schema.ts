import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

/** ADR-0102 §9.3: the avatar versions whose bytes may be orphaned, read by the scheduled sweep. Ids and a date only. */
export const AGENT_AVATAR_CLEANUPS_COLLECTION = 'agent_avatar_cleanups';

export interface AgentAvatarCleanupDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  agentId: Binary;
  version: number;
  /** The attempt that wrote the bytes; absent (null) for a key stored before storage ids existed. */
  storageId?: string | null;
  /** When the version was first noted; the sweep judges it once its grace is over. */
  notedAt: Date;
}

export const AgentAvatarCleanupSchema = new Schema<AgentAvatarCleanupDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    agentId: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    storageId: { type: String, required: false },
    notedAt: { type: Date, required: true },
  },
  { collection: AGENT_AVATAR_CLEANUPS_COLLECTION, versionKey: false, timestamps: false },
);

// One row per stored attempt of an agent: noting it again keeps the earliest date.
// No deployment ever held the earlier { tenantId, agentId, version } index: the collection is new on this branch (R3-legacy-unique-index-collision).
AgentAvatarCleanupSchema.index({ tenantId: 1, agentId: 1, version: 1, storageId: 1 }, { unique: true });
// The sweep reads the oldest rows of its tenant first.
AgentAvatarCleanupSchema.index({ tenantId: 1, notedAt: 1 });
