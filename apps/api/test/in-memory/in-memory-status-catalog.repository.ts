import type { StatusCatalogRepository } from '../../src/products/domain/status-catalog.repository.js';
import { StatusCatalog } from '../../src/products/domain/status-catalog.js';
import type { StatusCatalogSnapshot } from '../../src/products/domain/status-catalog.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository: one catalog per product, optimistic concurrency on the whole catalog. */
export class InMemoryStatusCatalogRepository implements StatusCatalogRepository {
  private readonly rows = new TenantRows<StatusCatalogSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findByProduct(productId: string): Promise<Option<StatusCatalog>> {
    const row = this.rows.get(productId);
    return Promise.resolve(row === undefined ? None : Some(StatusCatalog.fromSnapshot(row)));
  }

  save(catalog: StatusCatalog): Promise<Result<void, ConcurrencyError>> {
    const snapshot = catalog.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('StatusCatalog', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...catalog.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  clear(): void {
    this.rows.clear();
    this.outbox.length = 0;
  }
}
