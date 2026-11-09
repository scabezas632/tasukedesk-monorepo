import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { Product } from './product.js';
import type { CustomerIssuerTakenError, ProductPrefixTakenError } from './product.errors.js';

export interface ProductRepository {
  findById(id: string): Promise<Option<Product>>;
  /** The product of the organization whose ticket prefix (ADR-0018) is exactly `prefix`; the prefix is unique per organization and never changes. */
  findByPrefix(prefix: string): Promise<Option<Product>>;
  /**
   * Aggregate + outbox rows, one transaction. `Err(ProductPrefixTakenError)` when another product has the prefix and
   * `Err(CustomerIssuerTakenError)` when another product uses the customer token issuer (ADR-0023): the unique indexes
   * decide, so two concurrent writers cannot both succeed.
   */
  save(product: Product): Promise<Result<void, ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError>>;
}
