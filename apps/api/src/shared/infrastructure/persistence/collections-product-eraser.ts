import type { TenantScopedCollection } from './tenant-scoped-collection.js';
import { toBinary } from './uuid-binary.js';
import type { Binary } from './uuid-binary.js';

/**
 * One collection of a context whose documents exist only for a product (ADR-0114 §3): the filter that finds them (`productId`, or `_id` for a document per product)
 * and, when the delete dialog shows them, the kind they are counted as. The collection is tenant-scoped, so every count and delete is also scoped to the tenant.
 */
export interface ProductScopedCollection<K extends string> {
  /** Only counts and deletes, which take a filter: any document shape fits. */
  readonly collection: Pick<TenantScopedCollection<object>, 'countDocuments' | 'deleteMany'>;
  readonly filter: (productId: Binary) => Record<string, unknown>;
  readonly kind?: K;
}

/**
 * The products port `ProductDataEraser`, for a context whose data of a product is whole documents: it counts them by kind and deletes them, joining the unit of work
 * it is called in (each context builds one over its own collections and registers it). Shaped like the port without importing it: shared code knows no context.
 */
export class CollectionsProductEraser<K extends string> {
  constructor(
    readonly name: string,
    private readonly collections: readonly ProductScopedCollection<K>[],
  ) {}

  async count(target: { readonly productId: string }): Promise<Partial<Record<K, number>>> {
    const productId = toBinary(target.productId);
    const counts: Partial<Record<K, number>> = {};
    for (const { collection, filter, kind } of this.collections) {
      if (kind !== undefined) counts[kind] = (counts[kind] ?? 0) + (await collection.countDocuments(filter(productId)));
    }
    return counts;
  }

  async erase(target: { readonly productId: string }): Promise<undefined> {
    const productId = toBinary(target.productId);
    for (const { collection, filter } of this.collections) await collection.deleteMany(filter(productId));
    return undefined;
  }
}
