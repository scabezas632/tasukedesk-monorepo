import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { AgentNotFoundError, IdentityAlreadyLinkedError, InsufficientRoleError, InvalidAgentDataError, SelfAdministrationNotAllowedError } from '../domain/identity.errors.js';
import type { AgentAdministrationPolicy } from './agent-administration.policy.js';
import { loadAgent } from './load-agent.js';

export interface LinkAgentIdentityCommand {
  readonly actor: ActorRef;
  readonly agentId: string;
  readonly provider: string;
  readonly subject: string;
  readonly correlationId?: string;
}

export type LinkAgentIdentityError =
  | InsufficientRoleError | SelfAdministrationNotAllowedError | AgentNotFoundError | InvalidAgentDataError | IdentityAlreadyLinkedError | ConcurrencyError;

export class LinkAgentIdentity {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: LinkAgentIdentityCommand): Promise<Result<void, LinkAgentIdentityError>> {
    const allowed = this.policy.check(command.actor, 'LINK_IDENTITY', command.agentId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, LinkAgentIdentityError>> => {
      const loaded = await loadAgent(this.agents, command.agentId);
      if (loaded.isErr()) return loaded;
      const agent = loaded.unwrap();
      const linked = agent.linkIdentity({ provider: command.provider, subject: command.subject }, ctx);
      if (linked.isErr()) return linked;
      return this.agents.save(agent);
    });
  }
}
