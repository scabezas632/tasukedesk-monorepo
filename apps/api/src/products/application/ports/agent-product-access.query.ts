import type { ProductRole } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';

/**
 * What the products context needs to know about an agent: the role it holds in a product (ADR-0017: a team member holds
 * at least AGENT in the team's product). Agents live in the identity context, which implements this port; products never
 * imports identity's domain or storage. `None` covers an agent that does not exist, is inactive or has no role there: the
 * caller cannot, and need not, tell them apart.
 */
export interface AgentProductAccessQuery {
  roleIn(agentId: string, productId: string): Promise<Option<ProductRole>>;
}
