import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef, ProductRole } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import { InvalidAgentDataError } from '../domain/identity.errors.js';
import type { AgentNotFoundError, IdentityAlreadyLinkedError, InsufficientRoleError, MembershipAlreadyExistsError, MembershipNotFoundError, SelfAdministrationNotAllowedError } from '../domain/identity.errors.js';
import type { AgentAdministrationPolicy } from './agent-administration.policy.js';
import { loadAgent } from './load-agent.js';
import type { ProductExistenceQuery } from './ports/product-existence.query.js';

export interface GrantProductRoleCommand {
  readonly actor: ActorRef;
  readonly agentId: string;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  readonly role: ProductRole;
  readonly correlationId?: string;
}

export type GrantProductRoleError =
  | InsufficientRoleError | SelfAdministrationNotAllowedError | AgentNotFoundError | InvalidAgentDataError | MembershipAlreadyExistsError | MembershipNotFoundError | IdentityAlreadyLinkedError | ConcurrencyError;

/**
 * Sets the agent's role in a product: a grant when it has none there, a change otherwise. Nobody grants to themselves. The product must exist (asked through a port:
 * products are another context, as for `CreateApiKey`), after the policy, so that only a platform admin can find out which products exist; its id is the caller's text,
 * so any spelling of an id is that product and a value that is not an id never becomes a membership (`InvalidAgentDataError('productId')`).
 */
export class GrantProductRole {
  constructor(
    private readonly agents: AgentRepository,
    private readonly products: ProductExistenceQuery,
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
      // The agent of the path is looked for before the product that is said about it, as RevokeProductRole does.
      const productId = canonicalUuid(command.productId);
      if (productId === undefined || !(await this.products.exists(productId))) return Err(new InvalidAgentDataError('productId'));
      const agent = loaded.unwrap();
      const hasRole = agent.toSnapshot().memberships.some((m) => m.productId === productId);
      const applied = hasRole ? agent.changeProductRole(productId, command.role, ctx) : agent.grantProductRole(productId, command.role, ctx);
      if (applied.isErr()) return applied;
      return this.agents.save(agent);
    });
  }
}
