import { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import { hasAtLeast, roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef, ProductRole } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { CsatBreakdownDimension } from './ports/csat-survey-fact.store.js';
import type { Result } from '../../shared/kernel/result.js';

/**
 * ADR-0089 §3: who reads the CSAT report of a product. Only an agent with a role in the product, whatever its tenant mark (a tenant admin without a role
 * cannot read the product's tickets, ADR-0063, and the reasons are for those who can, ADR-0086 §8), and only when that role reaches the minimum the product
 * chose. Every role already reads every ticket of the product, so the minimum is a product choice, not a security boundary.
 */
export class SatisfactionReportPolicy {
  /** Before the product is read: a role in it, so an outsider cannot tell a product that does not exist from one it may not read. */
  member(actor: ActorRef, productId: string): Result<ProductRole, ProductAdministrationNotAllowedError> {
    if (actor.type !== 'AGENT') return Err(new ProductAdministrationNotAllowedError('PRODUCT_MEMBER'));
    const role = roleIn(actor, productId);
    return role.isSome() ? Ok(role.unwrap()) : Err(new ProductAdministrationNotAllowedError('PRODUCT_MEMBER'));
  }

  /** After the product is read: the role reaches the product's `reportMinimumRole`. */
  check(actor: ActorRef, productId: string, minimum: ProductRole): Result<void, ProductAdministrationNotAllowedError> {
    const role = this.member(actor, productId);
    if (role.isErr()) return role;
    if (hasAtLeast(role.unwrap(), minimum)) return Ok(undefined);
    // Only a role below the minimum gets here: a VIEWER under an AGENT minimum is told AGENT (ADR-0121); a VIEWER minimum lets every member through.
    return Err(new ProductAdministrationNotAllowedError(minimum === 'VIEWER' ? 'PRODUCT_MEMBER' : minimum));
  }

  /**
   * The breakdown follows `check`, except by assignee: how each agent is rated is for a SUPERVISOR or a PRODUCT_ADMIN of the product, even when the product opens the
   * report to every agent (user decision 2026-10-28). A higher minimum still wins.
   */
  checkBreakdown(actor: ActorRef, productId: string, minimum: ProductRole, dimension: CsatBreakdownDimension): Result<void, ProductAdministrationNotAllowedError> {
    const required = dimension === 'assignee' && !hasAtLeast(minimum, 'SUPERVISOR') ? 'SUPERVISOR' : minimum;
    return this.check(actor, productId, required);
  }
}
