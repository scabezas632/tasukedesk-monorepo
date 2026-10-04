import type { AgentProductAccessQuery } from '../../products/application/ports/agent-product-access.query.js';
import type { ProductRole } from '../../shared/kernel/actor-ref.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import type { AgentRepository } from '../domain/agent.repository.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Adapter of the products context's `AgentProductAccessQuery` over the agents (ADR-0017: a team member holds at least
 * AGENT in the team's product). Only an ACTIVE agent holds anything, so a deactivated one cannot be added to a team. A
 * platform admin without a membership holds no role: the mark is not a role.
 */
export class AgentProductAccess implements AgentProductAccessQuery {
  constructor(private readonly agents: AgentRepository) {}

  async roleIn(agentId: string, productId: string): Promise<Option<ProductRole>> {
    if (!UUID.test(agentId)) return None; // the repository converts ids to BSON UUIDs and would throw on this one
    const found = await this.agents.findById(agentId);
    if (found.isNone()) return None;
    const { active, memberships } = found.unwrap().toSnapshot();
    const role = active ? memberships.find((m) => m.productId === productId)?.role : undefined;
    return role === undefined ? None : Some(role);
  }
}
