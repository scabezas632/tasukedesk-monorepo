import { hasAtLeast, isTenantAdmin, roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';

const isAdminOf = (actor: Extract<ActorRef, { type: 'AGENT' }>, productId: string): boolean => roleIn(actor, productId).map((role) => hasAtLeast(role, 'PRODUCT_ADMIN')).unwrapOr(false);

/**
 * Pure (ADR-0104 §7, golden rule 9): who reads and who changes the MCP content switches of a product.
 *
 * - **TENANT_ADMIN**, in ANY product, even without a membership: an explicit exception to ADR-0026 that lives in this policy only (open question 3, decided by the
 *   product owner): turning a kind on authorizes data of the organization to leave to a third party, as the ADR-0070 switch does; it does not run the product.
 *   `ProductConfigurationPolicy` does not change, and every other setting of the product still needs a membership.
 * - **PRODUCT_ADMIN** of the product, only while the organization delegates it (`productAdminsMayConfigure`), one flag for the four kinds. Withdrawn, they still
 *   read the switches (and see them as not theirs to change).
 *
 * Anybody else neither reads nor changes them. Roles come from Tasuke, never from a token.
 */
export class ProductMcpContentPolicy {
  mayRead(actor: ActorRef, productId: string): Result<void, ProductAdministrationNotAllowedError> {
    if (actor.type !== 'AGENT') return Err(new ProductAdministrationNotAllowedError('PRODUCT_ADMIN'));
    return isTenantAdmin(actor) || isAdminOf(actor, productId) ? Ok(undefined) : Err(new ProductAdministrationNotAllowedError('PRODUCT_ADMIN'));
  }

  /** `delegated`: the organization's flag, read by the use case just before. A PRODUCT_ADMIN without it is told the change needs the TENANT_ADMIN. */
  mayConfigure(actor: ActorRef, productId: string, delegated: boolean): Result<void, ProductAdministrationNotAllowedError> {
    if (actor.type !== 'AGENT') return Err(new ProductAdministrationNotAllowedError('PRODUCT_ADMIN'));
    if (isTenantAdmin(actor)) return Ok(undefined);
    if (!isAdminOf(actor, productId)) return Err(new ProductAdministrationNotAllowedError('PRODUCT_ADMIN'));
    return delegated ? Ok(undefined) : Err(new ProductAdministrationNotAllowedError('TENANT_ADMIN'));
  }
}
