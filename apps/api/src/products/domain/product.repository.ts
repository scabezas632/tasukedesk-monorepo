import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { Product } from './product.js';
import type { ProductPrefixTakenError } from './product.errors.js';

export interface ProductRepository {
  findById(id: string): Promise<Option<Product>>;
  /**
   * Aggregate + outbox rows, one transaction. `Err(ProductPrefixTakenError)` when another product has the prefix: the
   * unique index decides, so two concurrent creations of one prefix cannot both succeed.
   */
  save(product: Product): Promise<Result<void, ConcurrencyError | ProductPrefixTakenError>>;
}
