import { hasAtLeast, roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { CannedResponseOwner } from '../domain/canned-response.js';

type Agent = Extract<ActorRef, { type: 'AGENT' }>;

const isAgent = (actor: ActorRef): actor is Agent => actor.type === 'AGENT';

/**
 * An agent with at least AGENT in the product. A role in another product grants nothing, and the tenant admin mark alone neither (ADR-0017); a VIEWER never sees,
 * uses or manages a quick reply (ADR-0121 §3).
 */
const memberOf = (actor: ActorRef, productId: string): actor is Agent => isAgent(actor) && roleIn(actor, productId).map((role) => hasAtLeast(role, 'AGENT')).unwrapOr(false);

const adminOf = (actor: ActorRef, productId: string): boolean => isAgent(actor) && roleIn(actor, productId).map((role) => hasAtLeast(role, 'PRODUCT_ADMIN')).unwrapOr(false);

/**
 * Who uses and who manages a quick reply of each scope (ADR-0080 §2). Pure: roles and team memberships come from the `ActorRef` the guards built from Tasuke
 * (golden rule 9). `teamIds` spans products, so a team check also asks for a role in THIS product (as `EscalationPolicy` does); that the team belongs to the
 * product is the use case's to check. Agents only: never a customer, a product API key or the system.
 *
 * - PRODUCT: every agent with a role in the product uses it; its PRODUCT_ADMIN manages it.
 * - TEAM: the members of the team (with a role in the product) use and manage it, and so does the PRODUCT_ADMIN.
 * - PERSONAL: only its owner, while they hold a role in the product. Nobody else, not even the PRODUCT_ADMIN or the tenant admin.
 *
 * Using a reply (it is offered in a composer, `canUse`) is narrower than seeing it: a TEAM reply is used by the members of its team only, so the PRODUCT_ADMIN
 * outside the team manages it and is not offered it.
 */
export class CannedResponsePolicy {
  canSee(actor: ActorRef, productId: string, owner: CannedResponseOwner): boolean {
    return owner.scope === 'PRODUCT' ? memberOf(actor, productId) : this.canManage(actor, productId, owner);
  }

  canUse(actor: ActorRef, productId: string, owner: CannedResponseOwner): boolean {
    if (!memberOf(actor, productId)) return false;
    switch (owner.scope) {
      case 'PRODUCT':
        return true;
      case 'TEAM':
        return actor.teamIds.includes(owner.teamId);
      case 'PERSONAL':
        return actor.agentId === owner.agentId;
    }
  }

  canManage(actor: ActorRef, productId: string, owner: CannedResponseOwner): boolean {
    if (!memberOf(actor, productId)) return false;
    switch (owner.scope) {
      case 'PRODUCT':
        return adminOf(actor, productId);
      case 'TEAM':
        return actor.teamIds.includes(owner.teamId) || adminOf(actor, productId);
      case 'PERSONAL':
        return actor.agentId === owner.agentId;
    }
  }
}
