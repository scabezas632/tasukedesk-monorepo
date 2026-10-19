import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

/** Tenant-scoped (ADR-0030): an invitation is issued, redeemed and burned inside its organization (ADR-0069 §3). */
export const AGENT_INVITATIONS_COLLECTION = 'agent_invitations';

/** An invitation to link an identity to an agent. `_id` is the SHA-256 of the link value: the value itself is never stored. The TTL index drops it once it expired. */
export interface AgentInvitationDoc {
  _id: string;
  tenantId: Binary;
  invitationId: Binary;
  agentId: Binary;
  providerId: Binary;
  issuedBy: Binary;
  createdAt: Date;
  expiresAt: Date;
}

export const AgentInvitationSchema = new Schema<AgentInvitationDoc>(
  {
    _id: { type: String, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    invitationId: { type: Schema.Types.UUID, required: true },
    agentId: { type: Schema.Types.UUID, required: true },
    providerId: { type: Schema.Types.UUID, required: true },
    issuedBy: { type: Schema.Types.UUID, required: true },
    createdAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { collection: AGENT_INVITATIONS_COLLECTION, versionKey: false, timestamps: false },
);

// One live invitation per agent (ADR-0069 §3, §5): issuing another replaces it.
AgentInvitationSchema.index({ tenantId: 1, agentId: 1 }, { unique: true });
// A TTL index must be single-field (MongoDB): the expiry is enforced by every query too, the TTL monitor only cleans up.
AgentInvitationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
