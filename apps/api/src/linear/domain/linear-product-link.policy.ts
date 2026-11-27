import { hasAtLeast, roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';

/**
 * Pure (ADR-0124 §1, golden rule 9): who reads and changes a product's Linear link. It is configuration of the product, so its PRODUCT_ADMIN, as with the
 * product's Slack channel (ADR-0017: the organization administrator without a role in the product does not run it; the organization's connection is
 * theirs). `productId` is canonical. Roles come from Tasuke, never from Linear.
 */
export class LinearProductLinkPolicy {
  mayAdminister(actor: ActorRef, productId: string): Result<void, ProductAdministrationNotAllowedError> {
    const admin = actor.type === 'AGENT' && roleIn(actor, productId).map((role) => hasAtLeast(role, 'PRODUCT_ADMIN')).unwrapOr(false);
    return admin ? Ok(undefined) : Err(new ProductAdministrationNotAllowedError('PRODUCT_ADMIN'));
  }
}
