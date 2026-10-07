import type { Model } from 'mongoose';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { TopicListCriteria, TopicReader, TopicRow } from '../../application/ports/topic.reader.js';
import type { TopicDoc } from './topic.schema.js';

/** The order of the list: newest first by id (UUIDv7 is the order of creation), which no write changes, so a page is the same page whatever happens to the topics. */
export const TOPIC_LIST_SORT = { _id: -1 } as const;

/** What the store reads of a topic: what a PRODUCT_ADMIN sees. The version and the key the unique index compares are not read. */
export const TOPIC_LIST_PROJECTION = { productId: 1, name: 1, archived: 1 } as const;

type Clause = Record<string, unknown>;

/**
 * The query of a page, or `undefined` when nothing can match (a product or a cursor that is not an id, which the BSON conversion would throw on). The product comes first
 * and the keyset (`_id` descending: the topics older than the cursor) second, which is the order of the index `{ productId, _id: -1 }`.
 */
export function topicListFilter(criteria: TopicListCriteria): Clause | undefined {
  const productId = canonicalUuid(criteria.productId);
  if (productId === undefined) return undefined;
  const filter: Clause = { productId: toBinary(productId) };
  if (criteria.after !== undefined) {
    const after = canonicalUuid(criteria.after);
    if (after === undefined) return undefined;
    filter['_id'] = { $lt: toBinary(after) };
  }
  return filter;
}

const rowOf = (doc: TopicDoc): TopicRow => ({ id: fromBinary(doc._id), productId: fromBinary(doc.productId), name: doc.name, archived: doc.archived });

export class MongoTopicReader implements TopicReader {
  constructor(private readonly topics: Model<TopicDoc>) {}

  async page(criteria: TopicListCriteria): Promise<readonly TopicRow[]> {
    const filter = topicListFilter(criteria);
    if (filter === undefined) return [];
    // The driver's collection, not the model: Mongoose casts a BSON UUID and refuses `$lt` on it, and the keyset needs it on `_id`.
    const docs = await this.topics.collection.find(filter, { projection: TOPIC_LIST_PROJECTION, sort: TOPIC_LIST_SORT, limit: criteria.limit }).toArray();
    return (docs as unknown as TopicDoc[]).map(rowOf);
  }
}
