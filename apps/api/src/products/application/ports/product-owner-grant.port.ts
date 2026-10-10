import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { ProductOwnerUnavailableError } from '../../domain/product.errors.js';

/**
 * ADR-0030 section 4: whoever creates a product becomes its PRODUCT_ADMIN. Agents live in the identity context, which implements this
 * port; products never imports identity's domain or storage. The grant joins the unit of work of `CreateProduct` and is recorded as the
 * agent's own `identity.product-role-granted` event (audited). It is not a self-grant over something that exists (ADR-0026): the product
 * is being created in the same unit of work.
 */
export interface ProductOwnerGrant {
  grantProductAdmin(agentId: string, productId: string, ctx: DomainContext): Promise<Result<void, ProductOwnerUnavailableError | ConcurrencyError>>;
}
