import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { CustomFieldCatalog } from './custom-field-catalog.js';

export interface CustomFieldCatalogRepository {
  /** The catalog of a product (its id is the product's): `None` for a product that never had a field (ADR-0118 §14: no migration seeds one). */
  findByProduct(productId: string): Promise<Option<CustomFieldCatalog>>;
  /**
   * ADR-0120 §7: the catalogs of the tenant with an entry adopted from the organization field `fieldId` (any letter case), active or archived; never one whose field of
   * the product has that id. What an organization archive or option change asks before writing, and the products its archive reaches.
   */
  findAdopting(fieldId: string): Promise<CustomFieldCatalog[]>;
  /** ADR-0120 §12: every catalog of the tenant with at least one entry adopted from the organization, active or archived; the organization page names its users from it. */
  findWithAdoptedFields(): Promise<CustomFieldCatalog[]>;
  /**
   * ADR-0120 §5 «Unificar»: the catalogs of the tenant with a field of the product (neither adopted nor merged), active or archived, whose key is `key` without
   * regard to letter case; empty for a text that is not a key. The organization page offers to unify an organization field with them.
   */
  findWithOwnFieldKey(key: string): Promise<CustomFieldCatalog[]>;
  /**
   * Aggregate + outbox rows, one transaction. `Err(ConcurrencyError)` on a stale write or a second creation of a product's catalog: the whole catalog is one document
   * under one version, so two admins changing it cannot both succeed on the same state (its rules span fields: a unique key, the limit, conditions without cycles).
   */
  save(catalog: CustomFieldCatalog): Promise<Result<void, ConcurrencyError>>;
}
