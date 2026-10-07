import { hasAtLeast, roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';

/** The products an actor may read: all of them, or exactly these. */
export type ProductScope = { readonly all: true } | { readonly all: false; readonly productIds: readonly string[] };

/**
 * Pure (ADR-0017): who reads what a product is (its name, prefix, whether it is active and how it verifies its customers). No document says it, so the narrowest rule that
 * works applies: whoever may CHANGE the product's configuration (a PRODUCT_ADMIN of it), plus the platform admin, who creates the products and grants their roles and so
 * has to know which exist. Nothing here reads ticket content, which the platform mark never gives. A role below PRODUCT_ADMIN reads nothing of the configuration (no
 * document gives AGENT or SUPERVISOR that, and each can still work its tickets). Roles come from Tasuke, never from a token.
 */
export class ProductReadPolicy {
  /** What the actor lists: every product for a platform admin, the products it runs for any other agent (possibly none). */
  scopeOf(actor: ActorRef): Result<ProductScope, ProductAdministrationNotAllowedError> {
    if (actor.type !== 'AGENT') return Err(new ProductAdministrationNotAllowedError('PRODUCT_ADMIN'));
    if (actor.platformAdmin) return Ok({ all: true });
    return Ok({ all: false, productIds: actor.memberships.filter((m) => hasAtLeast(m.role, 'PRODUCT_ADMIN')).map((m) => m.productId) });
  }

  check(actor: ActorRef, productId: string): Result<void, ProductAdministrationNotAllowedError> {
    if (actor.type !== 'AGENT') return Err(new ProductAdministrationNotAllowedError('PRODUCT_ADMIN'));
    if (actor.platformAdmin) return Ok(undefined);
    const allowed = roleIn(actor, productId).map((role) => hasAtLeast(role, 'PRODUCT_ADMIN')).unwrapOr(false);
    return allowed ? Ok(undefined) : Err(new ProductAdministrationNotAllowedError('PRODUCT_ADMIN'));
  }
}
