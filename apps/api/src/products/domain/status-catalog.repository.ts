import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { StatusCatalog } from './status-catalog.js';

export interface StatusCatalogRepository {
  /** The catalog of a product (its id is the product's): `None` for a product without one. */
  findByProduct(productId: string): Promise<Option<StatusCatalog>>;
  /**
   * Aggregate + outbox rows, one transaction. `Err(ConcurrencyError)` on a stale write or a second creation: the whole
   * catalog is one document under one version, so two admins changing different statuses cannot both succeed on the
   * same state (the invariants span the statuses: "a category never loses its last status").
   */
  save(catalog: StatusCatalog): Promise<Result<void, ConcurrencyError>>;
}
