import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

/** ADR-0102 §4.2: when each linked identity of an agent last opened a panel session. One row per identity; ids, the identity and an instant only. */
export const AGENT_SIGN_INS_COLLECTION = 'agent_sign_ins';

export interface AgentSignInDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  agentId: Binary;
  /** The provider's slug and the subject at it, as on the agent's identities: the subject is opaque, possibly personal, and never logged or answered. */
  provider: string;
  subject: string;
  lastSignInAt: Date;
}

export const AgentSignInSchema = new Schema<AgentSignInDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    agentId: { type: Schema.Types.UUID, required: true },
    provider: { type: String, required: true },
    subject: { type: String, required: true },
    lastSignInAt: { type: Date, required: true },
  },
  { collection: AGENT_SIGN_INS_COLLECTION, versionKey: false, timestamps: false },
);

// One row per identity of an agent; the profile reads an agent's rows by its prefix. The collection is new and starts empty (no backfill), so the index is built
// at boot by `model.init()` like any model's, and no migration is needed: no existing row can break it.
AgentSignInSchema.index({ tenantId: 1, agentId: 1, provider: 1, subject: 1 }, { unique: true });
