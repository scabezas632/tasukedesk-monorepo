import type { AppLogger } from '../../shared/application/app-logger.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import { IdentityAlreadyLinkedError, IdentityLinkedToAnotherAgentError } from '../domain/identity.errors.js';
import type { AdmittedAgent } from './admit-agent-identity.js';
import { AGENT_INVITATION_REDEEMED } from './agent-invitations.js';
import type { AgentOfIdentity, SignInAdmission, SignInIdentity } from './complete-oidc-sign-in.js';
import type { AgentByIdentityQuery, ActiveAgentAccess } from './ports/agent-by-identity.query.js';
import type { AgentInvitationStore } from './ports/agent-invitations.js';

/** Who records a redeem: the system, on behalf of the invitation an administrator issued (the person signing in grants themselves nothing). */
export const AGENT_INVITATION_REASON = 'agent-invitation';

/** Why a redeem was refused: a constant for the log, with the provider slug. Never the link value, its digest, the subject, the e-mail or the name (golden rule 7). */
export type RedeemRefusal =
  | 'UNKNOWN_OR_EXPIRED'
  | 'PROVIDER_MISMATCH'
  | 'AGENT_NOT_FOUND'
  | 'AGENT_INACTIVE'
  | 'IDENTITY_OF_ANOTHER_AGENT'
  | 'INVALID_CLAIMS'
  | 'CONCURRENT_REDEEM'
  | 'SAVE_FAILED';

/**
 * ADR-0069 §7: the sign-in that started with a valid invitation came back with a verified identity. In ONE unit of work: the invitation must still be live and of this
 * provider, its agent active (a deactivated agent is never revived, ADR-0046 §13), and the identity is linked to it (`identity.identity-linked`), unless the agent already
 * holds it, which is no error. The invitation is burned right before it counts, atomically (of two redeems with one value exactly one gets it), and the redeem is recorded
 * by the system with who issued it. An identity of ANOTHER agent of the organization is refused with its own outcome (`IdentityLinkedToAnotherAgentError`): an active holder
 * is seen before anything is written, a deactivated one by the unique index on save. Every refusal rolls back, so the invitation stays; all but that one answer `null`, the
 * generic 401. The agent gets in with the roles Tasuke gave it, never with a claim of the token (golden rule 9).
 */
export class RedeemAgentInvitation {
  constructor(
    private readonly agents: AgentRepository,
    private readonly identities: AgentByIdentityQuery,
    private readonly invitations: Pick<AgentInvitationStore, 'findValid' | 'consume'>,
    private readonly events: EventRecorder,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly logger: AppLogger,
  ) {}

  async execute(identity: SignInIdentity & { readonly invitationHash: string }): Promise<AdmittedAgent | IdentityLinkedToAnotherAgentError | null> {
    const { provider, claims, tenantId, invitationHash } = identity;
    const ctx = this.contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: AGENT_INVITATION_REASON } });
    const linked = { provider: provider.slug, subject: claims.subject };
    const redeemed = await this.unitOfWork.run(async (): Promise<Result<ActiveAgentAccess, RedeemRefusal>> => {
      const found = await this.invitations.findValid(invitationHash, ctx.now);
      if (found.isNone()) return Err('UNKNOWN_OR_EXPIRED');
      const invitation = found.unwrap();
      if (invitation.providerId !== provider.id) return Err('PROVIDER_MISMATCH');
      const loaded = await this.agents.findById(invitation.agentId);
      if (loaded.isNone()) return Err('AGENT_NOT_FOUND');
      const agent = loaded.unwrap();
      if (!agent.toSnapshot().active) return Err('AGENT_INACTIVE');
      const holder = await this.identities.findActive(linked.provider, linked.subject);
      if (holder.isSome() && holder.unwrap().agentId !== agent.id) return Err('IDENTITY_OF_ANOTHER_AGENT');
      const alreadyHeld = agent.toSnapshot().identities.some((held) => held.provider === linked.provider && held.subject === linked.subject);
      if (!alreadyHeld) {
        if (agent.linkIdentity(linked, ctx).isErr()) return Err('INVALID_CLAIMS');
        const saved = await this.agents.save(agent);
        // The unique index answers for a deactivated agent that holds the identity (the active one was seen above); a version conflict is another write that won the race.
        if (saved.isErr()) return Err(saveRefusalOf(saved.unwrapErr()));
      }
      // Burned last: a refusal before this line never spends it. A redeem that loses the race to burn it answers Err, and the unit of work (the outermost here)
      // rolls its link back: `MongoTransactionRunner` aborts on Err.
      if ((await this.invitations.consume(invitationHash, ctx.now)).isNone()) return Err('CONCURRENT_REDEEM');
      await this.events.record([
        eventOf(AGENT_INVITATION_REDEEMED, { type: 'Agent', id: agent.id, productId: null }, { agentId: agent.id, invitationId: invitation.id, provider: provider.slug, issuedBy: invitation.issuedBy }, ctx),
      ]);
      const { tenantAdmin, memberships } = agent.toSnapshot();
      return Ok({ agentId: agent.id, tenantAdmin, memberships });
    });
    if (redeemed.isErr()) {
      const outcome = redeemed.unwrapErr();
      this.logger.warn('agent_invitation_refused', { provider: provider.slug, outcome });
      return outcome === 'IDENTITY_OF_ANOTHER_AGENT' ? new IdentityLinkedToAnotherAgentError(provider.slug) : null;
    }
    const access = redeemed.unwrap();
    this.logger.info('agent_invitation_redeemed', { agentId: access.agentId, provider: provider.slug });
    return { ...access, provider: provider.slug, subject: claims.subject, release: async () => Promise.resolve() }; // the code flow spends nothing to give back
  }
}

const saveRefusalOf = (error: unknown): RedeemRefusal => {
  if (error instanceof IdentityAlreadyLinkedError) return 'IDENTITY_OF_ANOTHER_AGENT';
  return error instanceof ConcurrencyError ? 'CONCURRENT_REDEEM' : 'SAVE_FAILED';
};

/** A sign-in that started with an invitation redeems it (ADR-0069 §6); any other goes the usual way (`next`: the setup code, the linked agent, or JIT). */
export function invitingAgentOf(redeem: RedeemAgentInvitation, next: AgentOfIdentity): SignInAdmission {
  return async (identity) => {
    const { invitationHash } = identity;
    return invitationHash === undefined ? next(identity) : redeem.execute({ ...identity, invitationHash });
  };
}
