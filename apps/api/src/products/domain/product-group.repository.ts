import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { CustomerIssuerTakenError } from './product.errors.js';
import type { ProductGroup } from './product-group.js';

/** ADR-0116: the product groups of the organization. The adapter scopes every read and write to the tenant of the request (ADR-0030), as for products. */
export interface ProductGroupRepository {
  findById(id: string): Promise<Option<ProductGroup>>;
  /** Every group of the organization, oldest first: the list of «Productos › Grupos». */
  findAll(): Promise<readonly ProductGroup[]>;
  /**
   * Aggregate + outbox rows, one transaction; a group marked deleted (`ProductGroup.delete`) is removed, as a product is. `Err(CustomerIssuerTakenError)` when a
   * product or another group uses the customer token issuer (ADR-0116 §1): the global directory decides, so two concurrent writers cannot both succeed.
   */
  save(group: ProductGroup): Promise<Result<void, ConcurrencyError | CustomerIssuerTakenError>>;
}
