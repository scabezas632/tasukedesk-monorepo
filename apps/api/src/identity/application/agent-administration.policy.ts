import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InsufficientRoleError, SelfAdministrationNotAllowedError } from '../domain/identity.errors.js';

export const ADMINISTRATION_ACTIONS = [
  'REGISTER_AGENT',
  'LINK_IDENTITY',
  'GRANT_PRODUCT_ROLE',
  'REVOKE_PRODUCT_ROLE',
  'SET_PLATFORM_ADMIN',
  'DEACTIVATE_AGENT',
] as const;
export type AdministrationAction = (typeof ADMINISTRATION_ACTIONS)[number];

/** Actions that widen or remove access: nobody performs them on their own agent (decision after ADR-0017). */
const NO_SELF_ACTIONS: ReadonlySet<AdministrationAction> = new Set([
  'GRANT_PRODUCT_ROLE',
  'REVOKE_PRODUCT_ROLE',
  'SET_PLATFORM_ADMIN',
  'DEACTIVATE_AGENT',
]);

/** Pure (ADR-0017): only PLATFORM_ADMIN administers agents, and never its own roles. Roles come from Tasuke, not tokens. */
export class AgentAdministrationPolicy {
  check(actor: ActorRef, action: AdministrationAction, targetAgentId?: string): Result<void, InsufficientRoleError | SelfAdministrationNotAllowedError> {
    if (actor.type !== 'AGENT' || !actor.platformAdmin) return Err(new InsufficientRoleError('PLATFORM_ADMIN'));
    if (NO_SELF_ACTIONS.has(action) && targetAgentId === actor.agentId) return Err(new SelfAdministrationNotAllowedError());
    return Ok(undefined);
  }
}
