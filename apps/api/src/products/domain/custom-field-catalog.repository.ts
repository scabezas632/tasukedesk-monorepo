import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { CustomFieldCatalog } from './custom-field-catalog.js';

export interface CustomFieldCatalogRepository {
  /** The catalog of a product (its id is the product's): `None` for a product that never had a field (ADR-0118 §14: no migration seeds one). */
  findByProduct(productId: string): Promise<Option<CustomFieldCatalog>>;
  /**
   * Aggregate + outbox rows, one transaction. `Err(ConcurrencyError)` on a stale write or a second creation of a product's catalog: the whole catalog is one document
   * under one version, so two admins changing it cannot both succeed on the same state (its rules span fields: a unique key, the limit, conditions without cycles).
   */
  save(catalog: CustomFieldCatalog): Promise<Result<void, ConcurrencyError>>;
}
