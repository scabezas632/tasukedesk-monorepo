import type { InternalRequestTargetRow, InternalRequestTargetsReader } from '../../src/products/application/ports/internal-request-targets.reader.js';
import { activeTopicsOf } from '../../src/products/application/ports/topic-page.js';
import type { ProductSnapshot } from '../../src/products/domain/product.js';
import type { TopicTreeSnapshot } from '../../src/products/domain/topic-tree.js';

/** Same contract as the Mongo reader, over the rows of in-memory product and topic tree repositories (both tenant-scoped). */
export class InMemoryInternalRequestTargetsReader implements InternalRequestTargetsReader {
  constructor(
    private readonly products: { snapshots(): ProductSnapshot[] },
    private readonly trees: { snapshots(): TopicTreeSnapshot[] },
  ) {}

  list(): Promise<readonly InternalRequestTargetRow[]> {
    const trees = this.trees.snapshots();
    const rows = this.products
      .snapshots()
      .filter((s) => s.active && s.receivesInternalRequests)
      .map((s) => {
        const tree = trees.find((t) => t.id === s.id);
        return { id: s.id, name: s.name, topics: tree === undefined ? [] : activeTopicsOf(s.id, tree.topics) };
      });
    return Promise.resolve(rows);
  }
}
