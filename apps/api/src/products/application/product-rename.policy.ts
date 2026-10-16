import { hasAtLeast, isTenantAdmin, roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';

/**
 * Pure (product-owner decision of 2026-10-16): the name of a product belongs to the organization admin, who created it, and to the PRODUCT_ADMIN of THAT product, who runs
 * it. Unlike the rest of the configuration (`ProductConfigurationPolicy`), the tenant admin needs no membership here; a role in another product grants nothing. Roles come
 * from Tasuke, never from a token.
 */
export class ProductRenamePolicy {
  check(actor: ActorRef, productId: string): Result<void, ProductAdministrationNotAllowedError> {
    if (actor.type !== 'AGENT') return Err(new ProductAdministrationNotAllowedError('PRODUCT_ADMIN'));
    if (isTenantAdmin(actor)) return Ok(undefined);
    const allowed = roleIn(actor, productId).map((role) => hasAtLeast(role, 'PRODUCT_ADMIN')).unwrapOr(false);
    return allowed ? Ok(undefined) : Err(new ProductAdministrationNotAllowedError('PRODUCT_ADMIN'));
  }
}
