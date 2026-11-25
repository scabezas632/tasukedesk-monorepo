import { CUSTOM_FIELD_KEY_PATTERN, CustomFieldCatalog, CustomFieldScope, customFieldKeyOf } from '../../src/products/domain/custom-field-catalog.js';
import type { CustomFieldCatalogSnapshot } from '../../src/products/domain/custom-field-catalog.js';
import type { CustomFieldCatalogRepository } from '../../src/products/domain/custom-field-catalog.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository: one catalog per product, optimistic concurrency on the whole catalog. */
export class InMemoryCustomFieldCatalogRepository implements CustomFieldCatalogRepository {
  private readonly rows = new TenantRows<CustomFieldCatalogSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findByProduct(productId: string): Promise<Option<CustomFieldCatalog>> {
    const row = this.rows.get(productId);
    return Promise.resolve(row === undefined ? None : Some(CustomFieldCatalog.fromSnapshot(row)));
  }

  findAdopting(fieldId: string): Promise<CustomFieldCatalog[]> {
    const id = fieldId.toLowerCase();
    const rows = this.rows.values().filter((row) => row.fields.some((f) => f.id === id && f.scope === CustomFieldScope.ORGANIZATION));
    return Promise.resolve(rows.map((row) => CustomFieldCatalog.fromSnapshot(row)));
  }

  findWithAdoptedFields(): Promise<CustomFieldCatalog[]> {
    const rows = this.rows.values().filter((row) => row.fields.some((f) => f.scope === CustomFieldScope.ORGANIZATION));
    return Promise.resolve(rows.map((row) => CustomFieldCatalog.fromSnapshot(row)));
  }

  findWithOwnFieldKey(key: string): Promise<CustomFieldCatalog[]> {
    if (!CUSTOM_FIELD_KEY_PATTERN.test(key)) return Promise.resolve([]);
    const own = (f: CustomFieldCatalogSnapshot['fields'][number]): boolean => f.scope !== CustomFieldScope.ORGANIZATION && f.mergedInto === undefined && customFieldKeyOf(f.key) === customFieldKeyOf(key);
    return Promise.resolve(this.rows.values().filter((row) => row.fields.some(own)).map((row) => CustomFieldCatalog.fromSnapshot(row)));
  }

  save(catalog: CustomFieldCatalog): Promise<Result<void, ConcurrencyError>> {
    const snapshot = catalog.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('CustomFieldCatalog', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...catalog.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  clear(): void {
    this.rows.clear();
    this.outbox.length = 0;
  }
}
