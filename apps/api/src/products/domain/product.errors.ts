import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields, ids and prefixes only: never a rejected value or a free-text name (golden rule 7).

/**
 * ADR-0017: the actor lacks the role the action needs (PLATFORM_ADMIN creates products, PRODUCT_ADMIN of that product
 * runs its teams). The products context has its own error so that it never imports the identity domain.
 */
export class ProductAdministrationNotAllowedError extends DomainError {
  readonly code = 'PRODUCT_ADMINISTRATION_NOT_ALLOWED';
  constructor(readonly required: 'PLATFORM_ADMIN' | 'PRODUCT_ADMIN' | 'PRODUCT_MEMBER') {
    super(`This action requires ${required}`);
  }
}

export class ProductNotFoundError extends DomainError {
  readonly code = 'PRODUCT_NOT_FOUND';
  constructor(productId: string) {
    super(`Product ${productId} does not exist`);
  }
}

export class InvalidProductDataError extends DomainError {
  readonly code = 'INVALID_PRODUCT_DATA';
  constructor(readonly field: 'name' | 'prefix') {
    super(`Invalid product data: ${field}`);
  }
}

/**
 * ADR-0023: the issuer, key set URL or algorithms a product configured to verify its customers' tokens are not usable. The
 * message names the field only: a rejected URL may carry credentials and must never be echoed (golden rule 7).
 */
export class InvalidCustomerIdentityError extends DomainError {
  readonly code = 'INVALID_CUSTOMER_IDENTITY';
  constructor(readonly field: 'issuer' | 'jwksUri' | 'algorithms') {
    super(`Invalid customer identity: ${field}`);
  }
}

/**
 * ADR-0023: one issuer belongs to ONE product. A token is verified with the keys of the product its widget names and must
 * carry that product's issuer, so two products sharing one would let a token of the first open tickets of the second. Raised
 * by the repository, whose unique index is the only race-free check. The message never carries the issuer.
 */
export class CustomerIssuerTakenError extends DomainError {
  readonly code = 'CUSTOMER_ISSUER_TAKEN';
  constructor() {
    super('Another product already uses that customer token issuer');
  }
}

/** Prefixes are unique across products (ADR-0018). Raised by the repository, whose unique index is the only race-free check. */
export class ProductPrefixTakenError extends DomainError {
  readonly code = 'PRODUCT_PREFIX_TAKEN';
  constructor(readonly prefix: string) {
    super(`The prefix ${prefix} is already used by another product`);
  }
}
