import { hasAtLeast, isTenantAdmin, roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';

/** The products an actor may read: all of them, or exactly these. */
export type ProductScope = { readonly all: true } | { readonly all: false; readonly productIds: readonly string[] };

/**
 * Pure (ADR-0017, ADR-0038): who reads what a product is (its name, prefix, whether it is active). Everybody who holds a role in it, plus the platform admin, who creates the
 * products and grants their roles and so has to know which exist. How the product verifies its customers is the administrators' alone: the platform admin and the PRODUCT_ADMIN
 * of it (`readsCustomerIdentity`). Nothing here reads ticket content, which the platform mark never gives. Roles come from Tasuke, never from a token.
 */
export class ProductReadPolicy {
  /** What the actor lists: every product for a platform admin, the products where it holds a role for any other agent (possibly none). */
  scopeOf(actor: ActorRef): Result<ProductScope, ProductAdministrationNotAllowedError> {
    if (actor.type !== 'AGENT') return Err(new ProductAdministrationNotAllowedError('PRODUCT_MEMBER'));
    if (isTenantAdmin(actor)) return Ok({ all: true });
    return Ok({ all: false, productIds: actor.memberships.map((m) => m.productId) });
  }

  check(actor: ActorRef, productId: string): Result<void, ProductAdministrationNotAllowedError> {
    if (actor.type !== 'AGENT') return Err(new ProductAdministrationNotAllowedError('PRODUCT_MEMBER'));
    if (isTenantAdmin(actor)) return Ok(undefined);
    return roleIn(actor, productId).isSome() ? Ok(undefined) : Err(new ProductAdministrationNotAllowedError('PRODUCT_MEMBER'));
  }

  /** May the actor read how the product verifies its customers? The platform admin, as always, and the PRODUCT_ADMIN of the product (ADR-0038). */
  readsCustomerIdentity(actor: ActorRef, productId: string): boolean {
    if (actor.type !== 'AGENT') return false;
    return isTenantAdmin(actor) || roleIn(actor, productId).map((role) => hasAtLeast(role, 'PRODUCT_ADMIN')).unwrapOr(false);
  }
}
