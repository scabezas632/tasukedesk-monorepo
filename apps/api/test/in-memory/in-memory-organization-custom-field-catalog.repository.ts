import { OrganizationCustomFieldCatalog } from '../../src/products/domain/organization-custom-field-catalog.js';
import type { AdoptableCustomFieldDefinition } from '../../src/products/domain/custom-field-catalog.js';
import type { OrganizationCustomFieldCatalogSnapshot } from '../../src/products/domain/organization-custom-field-catalog.js';
import type { OrganizationCustomFieldCatalogRepository } from '../../src/products/domain/organization-custom-field-catalog.repository.js';
import { TenantIsolationError } from '../../src/shared/infrastructure/persistence/tenant-scoped-collection.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { testTenants } from '../support/tenant.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository: one catalog per organization (its id is the tenant's), optimistic concurrency on the whole catalog. */
export class InMemoryOrganizationCustomFieldCatalogRepository implements OrganizationCustomFieldCatalogRepository {
  private readonly rows = new TenantRows<OrganizationCustomFieldCatalogSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findByTenant(tenantId: string): Promise<Option<OrganizationCustomFieldCatalog>> {
    const row = this.rows.get(tenantId);
    return Promise.resolve(row === undefined ? None : Some(OrganizationCustomFieldCatalog.fromSnapshot(row)));
  }

  currentDefinitions(): Promise<readonly AdoptableCustomFieldDefinition[]> {
    const row = this.rows.get(testTenants.current());
    return Promise.resolve(row === undefined ? [] : OrganizationCustomFieldCatalog.fromSnapshot(row).fields());
  }

  save(catalog: OrganizationCustomFieldCatalog): Promise<Result<void, ConcurrencyError>> {
    const snapshot = catalog.toSnapshot();
    if (snapshot.id !== testTenants.current()) return Promise.reject(new TenantIsolationError('An organization custom field catalog is saved in its own tenant only'));
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('OrganizationCustomFieldCatalog', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...catalog.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  clear(): void {
    this.rows.clear();
    this.outbox.length = 0;
  }
}
