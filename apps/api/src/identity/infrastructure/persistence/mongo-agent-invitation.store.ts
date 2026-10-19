import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { AgentInvitation, AgentInvitationStore } from '../../application/ports/agent-invitations.js';
import type { AgentInvitationDoc } from './agent-invitation.schema.js';

function toInvitation(doc: AgentInvitationDoc): AgentInvitation {
  return {
    digest: doc._id,
    id: fromBinary(doc.invitationId),
    agentId: fromBinary(doc.agentId),
    providerId: fromBinary(doc.providerId),
    issuedBy: fromBinary(doc.issuedBy),
    createdAt: doc.createdAt,
    expiresAt: doc.expiresAt,
  };
}

/**
 * `AgentInvitationStore` behind the tenant chokepoint (ADR-0030), in the database of the organization: every caller (the sign-in start, its return once the attempt's
 * organization is entered, the agent administration) runs inside it, so a redeem or a burn joins the unit of work of the agent it links or deactivates. Burning is one
 * conditional `deleteOne` on the digest and the expiry: of two redeems with one value, only the one that deleted it wins. The TTL index is lazy, so every read checks the expiry.
 */
export class MongoAgentInvitationStore implements AgentInvitationStore {
  constructor(private readonly invitations: TenantScopedCollection<AgentInvitationDoc>) {}

  async issue(invitation: AgentInvitation): Promise<Result<Option<AgentInvitation>, ConcurrencyError>> {
    const replaced = await this.take({ agentId: toBinary(invitation.agentId) }, invitation.createdAt);
    try {
      await this.invitations.create([
        {
          _id: invitation.digest,
          invitationId: toBinary(invitation.id),
          agentId: toBinary(invitation.agentId),
          providerId: toBinary(invitation.providerId),
          issuedBy: toBinary(invitation.issuedBy),
          createdAt: invitation.createdAt,
          expiresAt: invitation.expiresAt,
        },
      ]);
    } catch (error) {
      // Another issue for the agent kept its invitation in between: that one stays the live one.
      if (isDuplicateKeyOn(error, 'tenantId', 'agentId')) return Err(new ConcurrencyError('AgentInvitation', invitation.agentId));
      throw error;
    }
    return Ok(replaced);
  }

  async findValid(digest: string, now: Date): Promise<Option<AgentInvitation>> {
    const doc = await this.invitations.findOne({ _id: digest, expiresAt: { $gt: now } });
    return doc === null ? None : Some(toInvitation(doc));
  }

  consume(digest: string, now: Date): Promise<Option<AgentInvitation>> {
    return this.take({ _id: digest, expiresAt: { $gt: now } }, now);
  }

  removeOf(agentId: string, now: Date): Promise<Option<AgentInvitation>> {
    return this.take({ agentId: toBinary(agentId) }, now);
  }

  async expiriesOf(agentIds: readonly string[], now: Date): Promise<ReadonlyMap<string, Date>> {
    if (agentIds.length === 0) return new Map();
    const docs = await this.invitations.find({ agentId: { $in: agentIds.map(toBinary) }, expiresAt: { $gt: now } }, { projection: { agentId: 1, expiresAt: 1 } });
    return new Map(docs.map((doc) => [fromBinary(doc.agentId), doc.expiresAt]));
  }

  /**
   * Deletes the invitation `filter` names (at most one: the digest or the agent is unique) and answers it when it was live at `now` and this call is the one that deleted
   * it. An expired one is deleted too (the TTL monitor may not have yet) but answered as nothing.
   */
  private async take(filter: Record<string, unknown>, now: Date): Promise<Option<AgentInvitation>> {
    const doc = await this.invitations.findOne(filter);
    if (doc === null) return None;
    const { deletedCount } = await this.invitations.deleteOne({ _id: doc._id });
    return deletedCount === 1 && doc.expiresAt > now ? Some(toInvitation(doc)) : None;
  }
}
