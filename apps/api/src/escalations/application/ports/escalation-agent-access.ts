import type { ProductRole } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';

/**
 * Asked of the identity context (ADR-0065 §3): the role an agent holds in a product NOW. `None` for a deactivated agent, one the organization does not have and
 * one without a role there. It is the question the products and ticketing contexts ask (`AgentProductAccessQuery`), so one identity adapter answers all three.
 */
export interface EscalationAgentAccess {
  roleIn(agentId: string, productId: string): Promise<Option<ProductRole>>;
}
