import type { ActorRef } from '../kernel/actor-ref.js';
import type { Option } from '../kernel/result.js';
import type { TenantId } from '../kernel/tenant-id.js';

/**
 * The actor an agent acts as NOW, for work that runs later on the agent's behalf (a scheduler task, ADR-0076 §2): built as the agent guard builds it, from the
 * agent as stored and the teams it belongs to today (golden rule 9: roles and teams always come from Tasuke Desk). `None` for an unknown or deactivated agent:
 * the work then acts for nobody.
 */
export interface AgentActors {
  actorOf(tenantId: TenantId, agentId: string): Promise<Option<Extract<ActorRef, { type: 'AGENT' }>>>;
}
