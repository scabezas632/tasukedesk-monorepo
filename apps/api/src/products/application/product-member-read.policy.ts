import { roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';

/**
 * Pure (ADR-0038, extending ADR-0017): who READS the configuration of a product (its statuses, topics, teams and the versions of its workflow). Everybody who holds a role in
 * THAT product: an AGENT needs the names behind the ids of the tickets they work, and the configuration is not personal data. The platform mark alone reads nothing (ADR-0017:
 * it gives no access to a product), and a role in another product grants nothing. Changing the configuration stays `ProductConfigurationPolicy`'s. Roles come from Tasuke,
 * never from a token.
 */
export class ProductMemberReadPolicy {
  check(actor: ActorRef, productId: string): Result<void, ProductAdministrationNotAllowedError> {
    const member = actor.type === 'AGENT' && roleIn(actor, productId).isSome();
    return member ? Ok(undefined) : Err(new ProductAdministrationNotAllowedError('PRODUCT_MEMBER'));
  }
}
