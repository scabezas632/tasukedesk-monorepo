import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InsufficientRoleError, SelfAdministrationNotAllowedError } from '../domain/identity.errors.js';
import { AgentReadScope } from './agent-read-scope.js';

export const ADMINISTRATION_ACTIONS = [
  'REGISTER_AGENT',
  'LINK_IDENTITY',
  // ADR-0069 §1: issuing or revoking an invitation is a link deferred, so, like LINK_IDENTITY, it is no self-administration.
  'INVITE_IDENTITY',
  'GRANT_PRODUCT_ROLE',
  'REVOKE_PRODUCT_ROLE',
  // ADR-0170 §9: a role in Dojo, granted apart from the one in Desk and by the same administrator.
  'GRANT_KNOWLEDGE_ROLE',
  'REVOKE_KNOWLEDGE_ROLE',
  // ADR-0173 §9: the role Publicador of Shirase, of the organization.
  'GRANT_BULLETIN_PUBLISHER',
  'REVOKE_BULLETIN_PUBLISHER',
  // ADR-0191 §2: the permission «Responsable de privacidad», of the organization.
  'GRANT_PRIVACY_OFFICER',
  'REVOKE_PRIVACY_OFFICER',
  'SET_TENANT_ADMIN',
  'DEACTIVATE_AGENT',
  'REACTIVATE_AGENT',
] as const;
export type AdministrationAction = (typeof ADMINISTRATION_ACTIONS)[number];

/** The actions that need no target: the agent they act on does not exist yet (registering). */
type TargetlessAction = 'REGISTER_AGENT';

/** Actions that widen or remove access: nobody performs them on their own agent (decision after ADR-0017). */
const NO_SELF_ACTIONS: ReadonlySet<AdministrationAction> = new Set([
  'GRANT_PRODUCT_ROLE',
  'REVOKE_PRODUCT_ROLE',
  'GRANT_KNOWLEDGE_ROLE',
  'REVOKE_KNOWLEDGE_ROLE',
  'GRANT_BULLETIN_PUBLISHER',
  'REVOKE_BULLETIN_PUBLISHER',
  'GRANT_PRIVACY_OFFICER',
  'REVOKE_PRIVACY_OFFICER',
  'SET_TENANT_ADMIN',
  'DEACTIVATE_AGENT',
  'REACTIVATE_AGENT',
]);

type Check = Result<void, InsufficientRoleError | SelfAdministrationNotAllowedError>;

/** Ids are compared as UUIDs are: case-insensitively, so another spelling of one's own id is still one's own. */
const sameAgent = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Pure (ADR-0017): only TENANT_ADMIN administers agents, and never its own roles. Roles come from Tasuke, not tokens.
 * Every action but registering needs its target: the types demand it and, should a caller get around them, the missing target is
 * treated as oneself (fail closed) instead of skipping the self check.
 *
 * READING the agents is not administration (ADR-0036): `readScope` says which agents the caller may read, all of them for a
 * TENANT_ADMIN or those that hold a role in a product the caller administers for a PRODUCT_ADMIN.
 */
export class AgentAdministrationPolicy {
  check(actor: ActorRef, action: TargetlessAction): Check;
  check(actor: ActorRef, action: Exclude<AdministrationAction, TargetlessAction>, targetAgentId: string): Check;
  check(actor: ActorRef, action: AdministrationAction, targetAgentId?: string): Check {
    if (actor.type !== 'AGENT' || !isTenantAdmin(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    if (NO_SELF_ACTIONS.has(action) && (targetAgentId === undefined || targetAgentId.trim() === '' || sameAgent(targetAgentId, actor.agentId))) {
      return Err(new SelfAdministrationNotAllowedError());
    }
    return Ok(undefined);
  }

  /** Which agents the caller may read (ADR-0036). Reading adds no privilege, so there is no self ban; the roles are the actor's, loaded from Tasuke at every request. */
  readScope(actor: ActorRef): Result<AgentReadScope, InsufficientRoleError> {
    if (actor.type === 'AGENT') {
      if (isTenantAdmin(actor)) return Ok(AgentReadScope.unrestricted());
      const administered = actor.memberships.filter((m) => m.role === 'PRODUCT_ADMIN').map((m) => m.productId);
      if (administered.length > 0) return Ok(AgentReadScope.ofProducts(administered));
    }
    return Err(new InsufficientRoleError('PRODUCT_ADMIN'));
  }
}
