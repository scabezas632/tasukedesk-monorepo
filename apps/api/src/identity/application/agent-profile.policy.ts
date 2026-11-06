import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { SelfOnlyOperationError } from '../domain/agent-profile.errors.js';
import { InsufficientRoleError } from '../domain/identity.errors.js';

/** The administrator who passed the check, narrowed for the caller (its id goes into the event). */
export type AgentActor = Extract<ActorRef, { type: 'AGENT' }>;

/** Ids are compared as UUIDs are: case-insensitively, so another spelling of one's own id is still one's own. */
const sameAgent = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * ADR-0102 §1.4, §7.1 (golden rule 9): who may change an agent's profile, decided by comparing the actor with the agent being changed. The guard only produced the actor.
 * The profile is the agent's own; a TENANT_ADMIN may only remove another agent's image (§2.10) and rename an agent with no trusted provider (§3.3).
 */
export class AgentProfilePolicy {
  /** Only the agent itself: nobody else may, not even a tenant admin, and never a customer, a service or the system. */
  ownProfile(actor: ActorRef, targetAgentId: string): Result<void, SelfOnlyOperationError> {
    return actor.type === 'AGENT' && targetAgentId.trim() !== '' && sameAgent(actor.agentId, targetAgentId) ? Ok(undefined) : Err(new SelfOnlyOperationError());
  }

  /** The two administrator exceptions of ADR-0102. Not self-administration (they widen no access), so an admin may also apply them to itself. */
  administerProfile(actor: ActorRef): Result<AgentActor, InsufficientRoleError> {
    return actor.type === 'AGENT' && isTenantAdmin(actor) ? Ok(actor) : Err(new InsufficientRoleError('TENANT_ADMIN'));
  }
}
