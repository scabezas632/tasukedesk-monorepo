import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { Agent } from '../domain/agent.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { IdentityAlreadyLinkedError, InsufficientRoleError, InvalidAgentDataError, SelfAdministrationNotAllowedError } from '../domain/identity.errors.js';
import type { AgentAdministrationPolicy } from './agent-administration.policy.js';

export interface RegisterAgentCommand {
  readonly actor: ActorRef;
  readonly displayName: string;
  /** Personal data: it only reaches the aggregate (Slack mapping), never events or logs. */
  readonly email?: string;
  readonly correlationId?: string;
}

export type RegisterAgentError = InsufficientRoleError | SelfAdministrationNotAllowedError | InvalidAgentDataError | ConcurrencyError | IdentityAlreadyLinkedError;

/** ADR-0017: no auto-provisioning. A platform admin creates the agent, then links its identity. */
export class RegisterAgent {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RegisterAgentCommand): Promise<Result<{ agentId: string }, RegisterAgentError>> {
    const allowed = this.policy.check(command.actor, 'REGISTER_AGENT');
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    // The driver re-runs the callback after a transient error: the aggregate (id, state, pending events) is built per attempt.
    return this.unitOfWork.run(async (): Promise<Result<{ agentId: string }, RegisterAgentError>> => {
      const created = Agent.register({ displayName: command.displayName, email: command.email }, ctx);
      if (created.isErr()) return created;
      const agent = created.unwrap();
      const saved = await this.agents.save(agent);
      if (saved.isErr()) return saved;
      return Ok({ agentId: agent.id });
    });
  }
}
