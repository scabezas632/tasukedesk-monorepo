import { hasAtLeast, roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';

/**
 * Pure (ADR-0017): configuring a product (its teams, statuses, workflow and topics) needs PRODUCT_ADMIN IN THAT
 * PRODUCT. A role in another product grants nothing here, and PLATFORM_ADMIN does not run a product it has no membership
 * in (least privilege: it grants the role to somebody else, ADR-0026). Roles come from Tasuke, never from a token.
 */
export class ProductConfigurationPolicy {
  check(actor: ActorRef, productId: string): Result<void, ProductAdministrationNotAllowedError> {
    if (actor.type !== 'AGENT') return Err(new ProductAdministrationNotAllowedError('PRODUCT_ADMIN'));
    const allowed = roleIn(actor, productId).map((role) => hasAtLeast(role, 'PRODUCT_ADMIN')).unwrapOr(false);
    return allowed ? Ok(undefined) : Err(new ProductAdministrationNotAllowedError('PRODUCT_ADMIN'));
  }
}
