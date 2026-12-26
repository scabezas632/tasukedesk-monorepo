import { ServiceCatalog } from '../../src/bulletins/domain/service-catalog.js';
import type { ServiceCatalogSnapshot } from '../../src/bulletins/domain/service-catalog.js';
import type { ServiceCatalogRepository } from '../../src/bulletins/domain/service-catalog.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository: one catalog per organization, optimistic concurrency on the whole of it. */
export class InMemoryServiceCatalogRepository implements ServiceCatalogRepository {
  private readonly rows = new TenantRows<ServiceCatalogSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findByTenant(tenantId: string): Promise<Option<ServiceCatalog>> {
    const row = this.rows.get(tenantId);
    return Promise.resolve(row === undefined ? None : Some(ServiceCatalog.fromSnapshot(row)));
  }

  findToName(tenantId: string): Promise<Option<ServiceCatalog>> {
    return this.findByTenant(tenantId);
  }

  save(catalog: ServiceCatalog): Promise<Result<void, ConcurrencyError>> {
    const snapshot = catalog.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('ServiceCatalog', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...catalog.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  clear(): void {
    this.rows.clear();
    this.outbox.length = 0;
  }
}
