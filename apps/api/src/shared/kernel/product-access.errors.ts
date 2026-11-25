import { DomainError } from './domain-error.js';

/**
 * ADR-0017, ADR-0038: the actor lacks the role a product action needs (TENANT_ADMIN creates products, PRODUCT_ADMIN of that product runs its teams, any role in the product
 * reads its configuration and its agents, the minimum role a product chose for its CSAT report (ADR-0089 §3) reads that report, and `AGENT` is what a VIEWER below that minimum is told (ADR-0121); `PRODUCT_MEMBER` is a role in THIS product, whereas the registry of companies asks for a role in ANY product and says so with its own value). One error in the kernel for every context that refuses on a product, so a client reads one stable code
 * (`PRODUCT_ADMINISTRATION_NOT_ALLOWED`) for "you are not a member of this product" whichever read it asked, as `InvalidListQueryError` does for lists. The products context
 * re-exports it from its own errors.
 */
export class ProductAdministrationNotAllowedError extends DomainError {
  readonly code = 'PRODUCT_ADMINISTRATION_NOT_ALLOWED';
  constructor(readonly required: 'TENANT_ADMIN' | 'PRODUCT_ADMIN' | 'SUPERVISOR' | 'AGENT' | 'PRODUCT_MEMBER') {
    super(`This action requires ${required}`);
  }
}

/** A product id that names no product. In the kernel so a context that reads a product through its own port (analytics) answers the same stable code. */
export class ProductNotFoundError extends DomainError {
  readonly code = 'PRODUCT_NOT_FOUND';
  /** `productId` is what the caller asked for: kept for the code that refused it, never in the message, which becomes the Problem `detail` (ADR-0095 §9). */
  constructor(readonly productId: string) {
    super('The product does not exist');
  }
}
