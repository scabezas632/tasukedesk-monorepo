import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { ServiceCatalog } from './service-catalog.js';

export interface ServiceCatalogRepository {
  /** The catalog of an organization (its id is the tenant's): `None` for one that never had a group or a component. */
  findByTenant(tenantId: string): Promise<Option<ServiceCatalog>>;
  /**
   * The same, for a write that names its components in another document: call it inside the unit of work of that write. Of it and a change of the catalog at the same
   * moment, one waits for the other, so a component is not deleted while a bulletin starts to name it. It changes nothing of the catalog.
   */
  findToName(tenantId: string): Promise<Option<ServiceCatalog>>;
  /**
   * Aggregate + outbox rows, one transaction. `Err(ConcurrencyError)` on a stale write or a second creation of an organization's catalog: the whole catalog is one
   * document under one version, so two writers cannot both succeed on the same state (its rules span entries: unique names, limits).
   */
  save(catalog: ServiceCatalog): Promise<Result<void, ConcurrencyError>>;
}
