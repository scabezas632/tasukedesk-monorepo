import type { AgentProductAccessQuery } from '../../products/application/ports/agent-product-access.query.js';
import type { ProductRole } from '../../shared/kernel/actor-ref.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { AgentRepository } from '../domain/agent.repository.js';

/**
 * Adapter of the products context's `AgentProductAccessQuery` over the agents (ADR-0017: a team member holds at least
 * AGENT in the team's product). Only an ACTIVE agent holds anything, so a deactivated one cannot be added to a team. A
 * platform admin without a membership holds no role: the mark is not a role.
 */
export class AgentProductAccess implements AgentProductAccessQuery {
  constructor(private readonly agents: AgentRepository) {}

  async roleIn(agentId: string, productId: string): Promise<Option<ProductRole>> {
    const id = canonicalUuid(agentId);
    if (id === undefined) return None; // the repository converts ids to BSON UUIDs and would throw on this one
    const product = canonicalUuid(productId) ?? productId; // memberships hold canonical ids; anything else matches none
    const found = await this.agents.findById(id);
    if (found.isNone()) return None;
    const { active, memberships } = found.unwrap().toSnapshot();
    const role = active ? memberships.find((m) => m.productId === product)?.role : undefined;
    return role === undefined ? None : Some(role);
  }
}
