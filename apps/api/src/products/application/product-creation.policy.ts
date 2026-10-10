import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';

/** Pure (ADR-0017): only PLATFORM_ADMIN creates products. A product role, even PRODUCT_ADMIN, does not; roles come from Tasuke, not tokens. */
export class ProductCreationPolicy {
  check(actor: ActorRef): Result<void, ProductAdministrationNotAllowedError> {
    return isTenantAdmin(actor) ? Ok(undefined) : Err(new ProductAdministrationNotAllowedError('PLATFORM_ADMIN'));
  }
}
