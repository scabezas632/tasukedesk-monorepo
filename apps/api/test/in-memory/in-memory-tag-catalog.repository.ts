import type { TagCatalogRepository } from '../../src/products/domain/tag-catalog.repository.js';
import { TagCatalog } from '../../src/products/domain/tag-catalog.js';
import type { TagCatalogSnapshot } from '../../src/products/domain/tag-catalog.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository: one catalog per product, optimistic concurrency on the whole catalog. */
export class InMemoryTagCatalogRepository implements TagCatalogRepository {
  private readonly rows = new TenantRows<TagCatalogSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findByProduct(productId: string): Promise<Option<TagCatalog>> {
    const row = this.rows.get(productId);
    return Promise.resolve(row === undefined ? None : Some(TagCatalog.fromSnapshot(row)));
  }

  findByTag(tagId: string): Promise<Option<TagCatalog>> {
    const row = [...this.rows.values()].find((r) => r.tags.some((t) => t.id === tagId));
    return Promise.resolve(row === undefined ? None : Some(TagCatalog.fromSnapshot(row)));
  }

  save(catalog: TagCatalog): Promise<Result<void, ConcurrencyError>> {
    const snapshot = catalog.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('TagCatalog', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...catalog.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  clear(): void {
    this.rows.clear();
    this.outbox.length = 0;
  }
}
