import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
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

/** Offboarding (ADR-0017): cuts Slack and token access at once. Unassigning tickets is a later slice (ticketing). */
export class DeactivateAgent {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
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
      return this.agents.save(agent);
    });
  }
}
