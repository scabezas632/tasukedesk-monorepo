import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { AdoptableCustomFieldDefinition } from './custom-field-catalog.js';
import type { OrganizationCustomFieldCatalog } from './organization-custom-field-catalog.js';

export interface OrganizationCustomFieldCatalogRepository {
  /** The catalog of an organization (its id is the tenant's): `None` for one that never had a field (ADR-0120 §5: no migration seeds one). */
  findByTenant(tenantId: string): Promise<Option<OrganizationCustomFieldCatalog>>;
  /**
   * ADR-0120 §2: the definitions of the tenant of the work in progress, archived ones included, empty for an organization without a catalog: what every read of a
   * product catalog composes its adopted fields with (label, help, options and whether the organization archived them).
   */
  currentDefinitions(): Promise<readonly AdoptableCustomFieldDefinition[]>;
  /**
   * Aggregate + outbox rows, one transaction. `Err(ConcurrencyError)` on a stale write or a second creation of an organization's catalog: the whole catalog is one
   * document under one version, so two admins changing it cannot both succeed on the same state (its rules span fields: a unique key, the limit).
   */
  save(catalog: OrganizationCustomFieldCatalog): Promise<Result<void, ConcurrencyError>>;
}
