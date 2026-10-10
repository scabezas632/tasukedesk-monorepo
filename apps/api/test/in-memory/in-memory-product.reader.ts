import type { ProductListCriteria, ProductReader, ProductRow } from '../../src/products/application/ports/product.reader.js';
import type { ProductSnapshot } from '../../src/products/domain/product.js';
import { identityRowOf } from '../../src/products/infrastructure/persistence/mongo-product.reader.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';

const rowOf = (s: ProductSnapshot): ProductRow => ({
  id: s.id,
  name: s.name,
  prefix: s.prefix,
  active: s.active,
  customerIdentity: s.customerIdentity === null ? null : identityRowOf(s.customerIdentity), // never the URL (its query may hold a secret) nor a key's material
});

/** Same contract as the Mongo reader, over the rows of an in-memory repository. */
export class InMemoryProductReader implements ProductReader {
  constructor(private readonly source: { snapshots(): ProductSnapshot[]; snapshotsInAnyTenant(): ProductSnapshot[] }) {}

  anyActiveProductAllows(origin: string): Promise<boolean> {
    return Promise.resolve(this.source.snapshotsInAnyTenant().some((s) => s.active && s.customerIdentity !== null && s.customerIdentity.allowedOrigins.includes(origin)));
  }

  page(criteria: ProductListCriteria): Promise<readonly ProductRow[]> {
    const wanted = criteria.productIds?.map(canonicalUuid);
    const after = criteria.after === undefined ? undefined : canonicalUuid(criteria.after);
    if ((wanted !== undefined && wanted.includes(undefined)) || (criteria.after !== undefined && after === undefined)) return Promise.resolve([]);
    const rows = this.source
      .snapshots()
      .filter((s) => wanted === undefined || wanted.includes(s.id))
      .filter((s) => after === undefined || s.id < after)
      .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      .slice(0, criteria.limit);
    return Promise.resolve(rows.map(rowOf));
  }

  findById(id: string): Promise<Option<ProductRow>> {
    const canonical = canonicalUuid(id);
    const found = canonical === undefined ? undefined : this.source.snapshots().find((s) => s.id === canonical);
    return Promise.resolve(found === undefined ? None : Some(rowOf(found)));
  }
}
