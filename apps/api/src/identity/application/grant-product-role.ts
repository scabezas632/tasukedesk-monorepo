import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef, ProductRole } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { AgentNotFoundError, IdentityAlreadyLinkedError, InsufficientRoleError, MembershipAlreadyExistsError, MembershipNotFoundError, SelfAdministrationNotAllowedError } from '../domain/identity.errors.js';
import type { AgentAdministrationPolicy } from './agent-administration.policy.js';
import { loadAgent } from './load-agent.js';

export interface GrantProductRoleCommand {
  readonly actor: ActorRef;
  readonly agentId: string;
  readonly productId: string;
  readonly role: ProductRole;
  readonly correlationId?: string;
}

export type GrantProductRoleError =
  | InsufficientRoleError | SelfAdministrationNotAllowedError | AgentNotFoundError | MembershipAlreadyExistsError | MembershipNotFoundError | IdentityAlreadyLinkedError | ConcurrencyError;

/** Sets the agent's role in a product: a grant when it has none there, a change otherwise. Nobody grants to themselves. */
export class GrantProductRole {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: GrantProductRoleCommand): Promise<Result<void, GrantProductRoleError>> {
    const allowed = this.policy.check(command.actor, 'GRANT_PRODUCT_ROLE', command.agentId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, GrantProductRoleError>> => {
      const loaded = await loadAgent(this.agents, command.agentId);
      if (loaded.isErr()) return loaded;
      const agent = loaded.unwrap();
      const hasRole = agent.toSnapshot().memberships.some((m) => m.productId === command.productId);
      const applied = hasRole
        ? agent.changeProductRole(command.productId, command.role, ctx)
        : agent.grantProductRole(command.productId, command.role, ctx);
      if (applied.isErr()) return applied;
      return this.agents.save(agent);
    });
  }
}
