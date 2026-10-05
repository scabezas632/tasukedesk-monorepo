import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import { MembershipNotFoundError } from '../domain/identity.errors.js';
import type { AgentNotFoundError, IdentityAlreadyLinkedError, InsufficientRoleError, SelfAdministrationNotAllowedError } from '../domain/identity.errors.js';
import type { AgentAdministrationPolicy } from './agent-administration.policy.js';
import { loadAgent } from './load-agent.js';

export interface RevokeProductRoleCommand {
  readonly actor: ActorRef;
  readonly agentId: string;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  readonly correlationId?: string;
}

export type RevokeProductRoleError =
  | InsufficientRoleError | SelfAdministrationNotAllowedError | AgentNotFoundError | MembershipNotFoundError | IdentityAlreadyLinkedError | ConcurrencyError;

/** The product is the caller's text: any spelling of an id finds the membership, and a value that is not an id is "no such role" (never repeated). */
export class RevokeProductRole {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RevokeProductRoleCommand): Promise<Result<void, RevokeProductRoleError>> {
    const allowed = this.policy.check(command.actor, 'REVOKE_PRODUCT_ROLE', command.agentId);
    if (allowed.isErr()) return allowed;
    const productId = canonicalUuid(command.productId);
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, RevokeProductRoleError>> => {
      const loaded = await loadAgent(this.agents, command.agentId);
      if (loaded.isErr()) return loaded;
      if (productId === undefined) return Err(new MembershipNotFoundError('unknown')); // not an id: no membership can be in it
      const agent = loaded.unwrap();
      const revoked = agent.revokeProductRole(productId, ctx);
      if (revoked.isErr()) return revoked;
      return this.agents.save(agent);
    });
  }
}
