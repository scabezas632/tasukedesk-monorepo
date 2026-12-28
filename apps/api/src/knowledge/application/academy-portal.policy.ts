import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import { ProductConfigurationPolicy } from '../../shared/kernel/product-configuration.policy.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AcademyPortalOwner } from '../domain/academy-portal.js';

/** Pure (ADR-0176 §1): a portal is of who administers the identity of its customers: the administrator of the product, or that of the organization when it is of a group. */
export class AcademyPortalPolicy {
  private readonly products = new ProductConfigurationPolicy();

  check(actor: ActorRef, owner: AcademyPortalOwner): Result<void, ProductAdministrationNotAllowedError> {
    if (owner.productId !== undefined) return this.products.check(actor, owner.productId);
    return isTenantAdmin(actor) ? Ok(undefined) : Err(new ProductAdministrationNotAllowedError('TENANT_ADMIN'));
  }
}
