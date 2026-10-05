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
  'LIST_AGENTS',
  'VIEW_AGENT',
] as const;
export type AdministrationAction = (typeof ADMINISTRATION_ACTIONS)[number];

/** The actions that need no target: the agent they act on does not exist yet (registering) or they act on none (listing). */
type TargetlessAction = 'REGISTER_AGENT' | 'LIST_AGENTS';

/** Actions that widen or remove access: nobody performs them on their own agent (decision after ADR-0017). */
const NO_SELF_ACTIONS: ReadonlySet<AdministrationAction> = new Set([
  'GRANT_PRODUCT_ROLE',
  'REVOKE_PRODUCT_ROLE',
  'SET_PLATFORM_ADMIN',
  'DEACTIVATE_AGENT',
]);

type Check = Result<void, InsufficientRoleError | SelfAdministrationNotAllowedError>;

/** Ids are compared as UUIDs are: case-insensitively, so another spelling of one's own id is still one's own. */
const sameAgent = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Pure (ADR-0017): only PLATFORM_ADMIN administers agents, and never its own roles. Roles come from Tasuke, not tokens.
 * Reading them (listing, viewing one) is administration too. Every action but those with no target (registering, listing) needs
 * its target: the types demand it and, should a caller get around them, the missing target is treated as oneself (fail closed)
 * instead of skipping the self check.
 */
export class AgentAdministrationPolicy {
  check(actor: ActorRef, action: TargetlessAction): Check;
  check(actor: ActorRef, action: Exclude<AdministrationAction, TargetlessAction>, targetAgentId: string): Check;
  check(actor: ActorRef, action: AdministrationAction, targetAgentId?: string): Check {
    if (actor.type !== 'AGENT' || !actor.platformAdmin) return Err(new InsufficientRoleError('PLATFORM_ADMIN'));
    if (NO_SELF_ACTIONS.has(action) && (targetAgentId === undefined || targetAgentId.trim() === '' || sameAgent(targetAgentId, actor.agentId))) {
      return Err(new SelfAdministrationNotAllowedError());
    }
    return Ok(undefined);
  }
}
