import { hasAtLeast, roleIn } from './actor-ref.js';
import type { ActorRef } from './actor-ref.js';
import { Err, Ok } from './result.js';
import type { Result } from './result.js';
import { ProductAdministrationNotAllowedError } from './product-access.errors.js';

/**
 * Pure (ADR-0017): configuring a product (its teams, statuses, workflow, topics and automation rules) needs PRODUCT_ADMIN IN THAT
 * PRODUCT. A role in another product grants nothing here, and TENANT_ADMIN does not run a product it has no membership
 * in (least privilege: it grants the role to somebody else, ADR-0026). Roles come from Tasuke, never from a token. In the kernel, like
 * `ProductMemberReadPolicy`, because every context that configures a product asks it; the products context re-exports it.
 */
export class ProductConfigurationPolicy {
  check(actor: ActorRef, productId: string): Result<void, ProductAdministrationNotAllowedError> {
    if (actor.type !== 'AGENT') return Err(new ProductAdministrationNotAllowedError('PRODUCT_ADMIN'));
    const allowed = roleIn(actor, productId).map((role) => hasAtLeast(role, 'PRODUCT_ADMIN')).unwrapOr(false);
    return allowed ? Ok(undefined) : Err(new ProductAdministrationNotAllowedError('PRODUCT_ADMIN'));
  }
}
