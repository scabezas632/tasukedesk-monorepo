import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { SessionRevocationReason } from '../domain/agent-session.js';
import type { AgentSessionRepository } from '../domain/agent-session.repository.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { AgentNotFoundError, IdentityAlreadyLinkedError, InsufficientRoleError, LastPlatformAdminError, SelfAdministrationNotAllowedError } from '../domain/identity.errors.js';
import type { AgentAdministrationPolicy } from './agent-administration.policy.js';
import { loadAgent } from './load-agent.js';
import { ensureNotLastPlatformAdmin } from './protect-last-platform-admin.js';

export interface DeactivateAgentCommand {
  readonly actor: ActorRef;
  readonly agentId: string;
  readonly correlationId?: string;
}

export type DeactivateAgentError =
  | InsufficientRoleError | SelfAdministrationNotAllowedError | AgentNotFoundError | LastPlatformAdminError | IdentityAlreadyLinkedError | ConcurrencyError;

/**
 * Offboarding (ADR-0017): cuts Slack and token access at once. It also revokes every open panel session of the agent in the same unit of work, each with its own event
 * (ADR-0040): the access token it holds lives out its 15 minutes, but nothing refreshes it. Unassigning tickets is a later slice (ticketing).
 */
export class DeactivateAgent {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly sessions: AgentSessionRepository,
  ) {}

  async execute(command: DeactivateAgentCommand): Promise<Result<void, DeactivateAgentError>> {
    const allowed = this.policy.check(command.actor, 'DEACTIVATE_AGENT', command.agentId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, DeactivateAgentError>> => {
      const loaded = await loadAgent(this.agents, command.agentId);
      if (loaded.isErr()) return loaded;
      const agent = loaded.unwrap();
      const protectedAdmin = await ensureNotLastPlatformAdmin(this.agents, agent);
      if (protectedAdmin.isErr()) return protectedAdmin;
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
      return Ok(undefined);
    });
  }
}
