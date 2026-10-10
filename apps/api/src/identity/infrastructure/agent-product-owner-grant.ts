import type { ProductOwnerGrant } from '../../products/application/ports/product-owner-grant.port.js';
import { ProductOwnerUnavailableError } from '../../products/domain/product.errors.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentRepository } from '../domain/agent.repository.js';

/**
 * Adapter of the products context's `ProductOwnerGrant` (ADR-0030 section 4): the creator of a product becomes its PRODUCT_ADMIN, in the unit of
 * work of `CreateProduct`, as the agent's own `identity.product-role-granted` event. Only an ACTIVE agent can own a product; a membership that
 * already exists or an identity conflict cannot happen for a product created in this unit of work, so either is a bug.
 */
export class AgentProductOwnerGrant implements ProductOwnerGrant {
  constructor(private readonly agents: AgentRepository) {}

  async grantProductAdmin(agentId: string, productId: string, ctx: DomainContext): Promise<Result<void, ProductOwnerUnavailableError | ConcurrencyError>> {
    const found = await this.agents.findById(agentId);
    if (found.isNone() || !found.unwrap().toSnapshot().active) return Err(new ProductOwnerUnavailableError());
    const agent = found.unwrap();
    const granted = agent.grantProductRole(productId, 'PRODUCT_ADMIN', ctx);
    if (granted.isErr()) throw new Error('AgentProductOwnerGrant: the creator already holds a role in a product that is being created');
    const saved = await this.agents.save(agent);
    if (saved.isErr()) {
      const error = saved.unwrapErr();
      if (error.code === 'IDENTITY_ALREADY_LINKED') throw new Error('AgentProductOwnerGrant: granting a role changed no identity');
      return Err(error);
    }
    return Ok(undefined);
  }
}
