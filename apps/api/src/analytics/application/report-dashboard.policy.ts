import { hasAtLeast, roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef, ProductRole } from '../../shared/kernel/actor-ref.js';
import { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import { Err, None, Ok, Some } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { isAboutAssignees } from '../domain/report-card.js';
import type { ReportCard } from '../domain/report-card.js';

/**
 * ADR-0192 §4: who creates report dashboards and who sees which. As in ADR-0089 §3, only a role in the product counts, whatever the tenant mark of the agent: an
 * admin of the organization without one reads none of its tickets either.
 */
export class ReportDashboardPolicy {
  /** The caller's role in the product: without one, an outsider cannot tell a product that does not exist from one it may not read. */
  member(actor: ActorRef, productId: string): Result<ProductRole, ProductAdministrationNotAllowedError> {
    const role = actor.type === 'AGENT' ? roleIn(actor, productId) : undefined;
    return role?.isSome() === true ? Ok(role.unwrap()) : Err(new ProductAdministrationNotAllowedError('PRODUCT_MEMBER'));
  }

  /** Who creates, edits, deletes and tries a card that is not saved: a SUPERVISOR or a PRODUCT_ADMIN of the product. */
  creator(actor: ActorRef, productId: string): Result<ProductRole, ProductAdministrationNotAllowedError> {
    const role = this.member(actor, productId);
    if (role.isErr() || hasAtLeast(role.unwrap(), 'SUPERVISOR')) return role;
    return Err(new ProductAdministrationNotAllowedError('SUPERVISOR'));
  }

  /** §8: the least of the caller's roles in the products of a list. None unless they have one in every one of them, so two people never read different figures in one dashboard. */
  leastRole(actor: ActorRef, productIds: readonly string[]): Option<ProductRole> {
    const roles = productIds.map((productId) => this.member(actor, productId));
    const [first, ...others] = roles.flatMap((role) => (role.isOk() ? [role.unwrap()] : []));
    if (first === undefined || roles.some((role) => role.isErr())) return None;
    return Some(others.reduce((least, role) => (hasAtLeast(role, least) ? least : role), first));
  }

  /** §8: who creates, edits and deletes a dashboard of several products: a SUPERVISOR or a PRODUCT_ADMIN of every one. Answers the least of their roles. */
  creatorInAll(actor: ActorRef, productIds: readonly string[]): Result<ProductRole, ProductAdministrationNotAllowedError> {
    const role = this.leastRole(actor, productIds);
    return role.isSome() && hasAtLeast(role.unwrap(), 'SUPERVISOR') ? Ok(role.unwrap()) : Err(new ProductAdministrationNotAllowedError('SUPERVISOR'));
  }

  /** Nobody publishes for a role above their own: they would not see what they published. */
  mayPublishFor(role: ProductRole, minimumRole: ProductRole): boolean {
    return hasAtLeast(role, minimumRole);
  }

  canSee(role: ProductRole, dashboard: { readonly minimumRole: ProductRole }): boolean {
    return hasAtLeast(role, dashboard.minimumRole);
  }

  /** The cards of a dashboard the role reads: how each agent does is for a SUPERVISOR or above, whoever else sees the dashboard (user decision 2026-10-28, ADR-0089). */
  cardsFor(role: ProductRole, cards: readonly ReportCard[]): readonly ReportCard[] {
    return hasAtLeast(role, 'SUPERVISOR') ? cards : cards.filter((card) => !isAboutAssignees(card));
  }
}
