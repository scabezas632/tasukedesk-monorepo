import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { activeTopicsOf, topicPageOf } from '../../application/ports/topic-page.js';
import type { TopicListCriteria, TopicReader, TopicRow } from '../../application/ports/topic.reader.js';
import { topicOf } from './mongo-topic-tree.repository.js';
import type { TopicTreeDoc } from './topic-tree.schema.js';

/** What the store reads of a tree: its topics. The version is not read. */
export const TOPIC_TREE_PROJECTION = { topics: 1 } as const;

/**
 * The topics of a product are one document (ADR-0042, `_id` = the product): a page is one read by `_id` and a cut of its topics, newest first. A product or a cursor
 * that is not an id answers nothing (the BSON conversion would throw on it).
 */
export class MongoTopicReader implements TopicReader {
  constructor(private readonly trees: TenantScopedCollection<TopicTreeDoc>) {}

  async page(criteria: TopicListCriteria): Promise<readonly TopicRow[]> {
    const productId = canonicalUuid(criteria.productId);
    const after = criteria.after === undefined ? undefined : canonicalUuid(criteria.after);
    if (productId === undefined || (criteria.after !== undefined && after === undefined)) return [];
    const doc = await this.trees.findOne({ _id: toBinary(productId) }, { projection: TOPIC_TREE_PROJECTION });
    return doc === null ? [] : topicPageOf(productId, doc.topics.map(topicOf), { limit: criteria.limit, ...(after === undefined ? {} : { after }) });
  }

  async activeOfProduct(productId: string): Promise<readonly TopicRow[]> {
    const id = canonicalUuid(productId);
    if (id === undefined) return [];
    const doc = await this.trees.findOne({ _id: toBinary(id) }, { projection: TOPIC_TREE_PROJECTION });
    return doc === null ? [] : activeTopicsOf(id, doc.topics.map(topicOf));
  }
}
