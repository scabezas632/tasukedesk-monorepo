import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef, KnowledgeRole } from '../../shared/kernel/actor-ref.js';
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

export interface GrantKnowledgeRoleCommand {
  readonly actor: ActorRef;
  readonly agentId: string;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  readonly role: KnowledgeRole;
  readonly correlationId?: string;
}

export type GrantKnowledgeRoleError =
  | InsufficientRoleError | SelfAdministrationNotAllowedError | AgentNotFoundError | InvalidAgentDataError | MembershipAlreadyExistsError | MembershipNotFoundError | IdentityAlreadyLinkedError | ConcurrencyError;

/**
 * ADR-0170 §9: sets the person's role in Dojo in a product, a grant when they have none there and a change otherwise. The same rules as the role in Desk (`GrantProductRole`), which
 * it never touches: the organization's administrator only, never on oneself, and the product must exist (asked after the policy).
 */
export class GrantKnowledgeRole {
  constructor(
    private readonly agents: AgentRepository,
    private readonly products: ProductExistenceQuery,
    private readonly policy: AgentAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: GrantKnowledgeRoleCommand): Promise<Result<void, GrantKnowledgeRoleError>> {
    const allowed = this.policy.check(command.actor, 'GRANT_KNOWLEDGE_ROLE', command.agentId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, GrantKnowledgeRoleError>> => {
      const loaded = await loadAgent(this.agents, command.agentId);
      if (loaded.isErr()) return loaded;
      // The agent of the path is looked for before the product that is said about it, as RevokeKnowledgeRole does.
      const productId = canonicalUuid(command.productId);
      if (productId === undefined || !(await this.products.exists(productId))) return Err(new InvalidAgentDataError('productId'));
      const agent = loaded.unwrap();
      const hasRole = agent.toSnapshot().knowledgeMemberships.some((m) => m.productId === productId);
      const applied = hasRole ? agent.changeKnowledgeRole(productId, command.role, ctx) : agent.grantKnowledgeRole(productId, command.role, ctx);
      if (applied.isErr()) return applied;
      return this.agents.save(agent);
    });
  }
}
