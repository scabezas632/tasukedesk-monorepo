import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { InternalRequestTargetRow, InternalRequestTargetsReader } from '../../application/ports/internal-request-targets.reader.js';
import { activeTopicsOf } from '../../application/ports/topic-page.js';
import { topicOf } from './mongo-topic-tree.repository.js';
import { TOPIC_TREE_PROJECTION } from './mongo-topic.reader.js';
import type { ProductDoc } from './product.schema.js';
import type { TopicTreeDoc } from './topic-tree.schema.js';

/** ADR-0110 §2: the active products with the flag on. A document stored before ADR-0110 has no flag, so it never matches: it does not receive internal requests. */
export const INTERNAL_REQUEST_TARGET_FILTER = { receivesInternalRequests: true, active: true } as const;
/** What is read of a target product: its name. Never its customer identity, its settings or its version. */
export const INTERNAL_REQUEST_TARGET_PROJECTION = { name: 1 } as const;

/**
 * Two reads in the tenant of the request (the TenantScopedCollection stamps it): the products, then the topic trees of those products alone (`_id` = the product,
 * ADR-0042). An organization has a handful of products, so the tenant's `_id` index of the products answers the first without an index of its own.
 */
export class MongoInternalRequestTargetsReader implements InternalRequestTargetsReader {
  constructor(
    private readonly products: TenantScopedCollection<ProductDoc>,
    private readonly trees: TenantScopedCollection<TopicTreeDoc>,
  ) {}

  async list(): Promise<readonly InternalRequestTargetRow[]> {
    const products = await this.products.driver.find(INTERNAL_REQUEST_TARGET_FILTER, { projection: INTERNAL_REQUEST_TARGET_PROJECTION });
    if (products.length === 0) return [];
    const trees = await this.trees.driver.find({ _id: { $in: products.map((doc) => doc._id) } }, { projection: TOPIC_TREE_PROJECTION });
    const topicsByProduct = new Map(trees.map((tree) => [fromBinary(tree._id), tree.topics] as const));
    return products.map((doc) => {
      const id = fromBinary(doc._id);
      const topics = topicsByProduct.get(id);
      return { id, name: doc.name, topics: topics === undefined ? [] : activeTopicsOf(id, topics.map(topicOf)) };
    });
  }
}
