import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { OrganizationCustomFieldCatalog } from './organization-custom-field-catalog.js';

export interface OrganizationCustomFieldCatalogRepository {
  /** The catalog of an organization (its id is the tenant's): `None` for one that never had a field (ADR-0120 §5: no migration seeds one). */
  findByTenant(tenantId: string): Promise<Option<OrganizationCustomFieldCatalog>>;
  /**
   * Aggregate + outbox rows, one transaction. `Err(ConcurrencyError)` on a stale write or a second creation of an organization's catalog: the whole catalog is one
   * document under one version, so two admins changing it cannot both succeed on the same state (its rules span fields: a unique key, the limit).
   */
  save(catalog: OrganizationCustomFieldCatalog): Promise<Result<void, ConcurrencyError>>;
}
