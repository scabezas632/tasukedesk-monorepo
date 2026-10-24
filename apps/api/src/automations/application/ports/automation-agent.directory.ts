import type { ProductRole } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';

/**
 * Asked of the identity context (ADR-0063 §3): the role an agent holds in a product, to know whether a rule may name them (an assignee, someone to notify).
 * `None` covers an agent the organization does not have, an inactive one and one without a role there. The same question ticketing asks to assign a ticket,
 * so one identity adapter answers both (`AgentProductAccessQuery`).
 */
export interface AutomationAgentDirectory {
  roleIn(agentId: string, productId: string): Promise<Option<ProductRole>>;
}
