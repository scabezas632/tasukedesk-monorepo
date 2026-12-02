import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { SessionRevocationReason } from '../domain/agent-session.js';
import type { AgentSessionRepository } from '../domain/agent-session.repository.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { PersonalAccessTokenRepository } from '../domain/personal-access-token.repository.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import type { AgentNotFoundError, IdentityAlreadyLinkedError, InsufficientRoleError, LastSigningInTenantAdminError, LastTenantAdminError, SelfAdministrationNotAllowedError } from '../domain/identity.errors.js';
import type { AgentAdministrationPolicy } from './agent-administration.policy.js';
import { burnInvitationOf } from './agent-invitations.js';
import { loadAgent } from './load-agent.js';
import type { AgentInvitationStore } from './ports/agent-invitations.js';
import { ensureAdminsCanStillSignIn, ensureNotLastTenantAdmin } from './protect-last-tenant-admin.js';

export interface DeactivateAgentCommand {
  readonly actor: ActorRef;
  readonly agentId: string;
  readonly correlationId?: string;
}

export type DeactivateAgentError =
  | InsufficientRoleError | SelfAdministrationNotAllowedError | AgentNotFoundError | LastTenantAdminError | LastSigningInTenantAdminError | IdentityAlreadyLinkedError | ConcurrencyError;

/**
 * Offboarding (ADR-0017): cuts Slack and token access at once. It also revokes every open panel session of the agent in the same unit of work, each with its own event
 * (ADR-0040): the access token it holds lives out its 15 minutes, but nothing refreshes it. What the agent held is let go afterwards, by its event
 * `identity.agent-deactivated` (ADR-0065): products takes it out of its teams, ticketing unassigns its tickets and escalations releases
 * the escalations it took. Every personal access token it holds is revoked in the same unit of work, each with its own event naming the administrator (ADR-0131 §6): reactivating
 * the agent does not revive them, it creates new ones. Its live invitation, if any, is burned in the same unit of work (ADR-0069 §5); a reactivation does not revive it.
 */
export class DeactivateAgent {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly sessions: AgentSessionRepository,
    /** The enabled providers of the organization: the remaining admins must still be able to sign in through one (ADR-0046 §11). */
    private readonly providers: Pick<AgentIdentityProviderRepository, 'findEnabled'>,
    private readonly invitations: Pick<AgentInvitationStore, 'removeOf'>,
    private readonly events: EventRecorder,
    private readonly personalAccessTokens: Pick<PersonalAccessTokenRepository, 'findUnrevokedOfAgent' | 'save'>,
  ) {}

  async execute(command: DeactivateAgentCommand): Promise<Result<void, DeactivateAgentError>> {
    const allowed = this.policy.check(command.actor, 'DEACTIVATE_AGENT', command.agentId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, DeactivateAgentError>> => {
      const loaded = await loadAgent(this.agents, command.agentId);
      if (loaded.isErr()) return loaded;
      const agent = loaded.unwrap();
      const protectedAdmin = await ensureNotLastTenantAdmin(this.agents, agent);
      if (protectedAdmin.isErr()) return protectedAdmin;
      const signIn = await ensureAdminsCanStillSignIn(this.agents, this.providers, agent, []); // deactivated: it is no way in any more (ADR-0046 §11)
      if (signIn.isErr()) return signIn;
      const done = agent.deactivate(ctx);
      if (done.isErr()) return done;
      const saved = await this.agents.save(agent);
      if (saved.isErr()) return saved;
      for (const session of await this.sessions.findActiveByAgent(agent.id)) {
        session.revoke(SessionRevocationReason.AGENT_DEACTIVATED, ctx);
        const revoked = await this.sessions.save(session);
        // A refresh that commits after the read above makes Mongo refuse this write of the transaction (a write conflict, thrown as a TransientTransactionError); the unit of work
        // then runs the whole deactivation again against what the refresh wrote, so offboarding is not refused by a race (pinned by deactivate-agent-sessions.mongo.spec.ts). A version
        // mismatch cannot happen inside a snapshot transaction; if a store ever reports one, the transaction rolls back (the agent stays active) and the caller gets the retryable 409.
        if (revoked.isErr()) return revoked;
      }
      for (const token of await this.personalAccessTokens.findUnrevokedOfAgent(agent.id)) {
        token.revoke(ctx);
        const revoked = await this.personalAccessTokens.save(token);
        if (revoked.isErr()) return revoked; // as for the sessions above: the transaction rolls back and the caller gets the retryable 409
      }
      await burnInvitationOf(this.invitations, this.events, agent.id, 'AGENT_DEACTIVATED', ctx);
      return Ok(undefined);
    });
  }
}
