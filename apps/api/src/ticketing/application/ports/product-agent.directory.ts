import type { ProductRole } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';

/**
 * Asked of the identity context (ADR-0062 §3): the role an agent holds in a product, to know whether they can be the assignee of one of its tickets. `None` covers
 * an agent the organization does not have, an inactive one and one without a role there: the use case cannot, and need not, tell them apart. It is the same
 * question the products context asks (`AgentProductAccessQuery`), so one identity adapter answers both.
 */
export interface ProductAgentDirectory {
  roleIn(agentId: string, productId: string): Promise<Option<ProductRole>>;
}
