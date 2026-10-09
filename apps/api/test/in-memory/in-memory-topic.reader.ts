import { topicPageOf } from '../../src/products/application/ports/topic-page.js';
import type { TopicListCriteria, TopicReader, TopicRow } from '../../src/products/application/ports/topic.reader.js';
import type { TopicTreeSnapshot } from '../../src/products/domain/topic-tree.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';

/** Same contract as the Mongo reader, over the trees of an in-memory repository. */
export class InMemoryTopicReader implements TopicReader {
  constructor(private readonly source: { snapshots(): TopicTreeSnapshot[] }) {}

  page(criteria: TopicListCriteria): Promise<readonly TopicRow[]> {
    const productId = canonicalUuid(criteria.productId);
    const after = criteria.after === undefined ? undefined : canonicalUuid(criteria.after);
    if (productId === undefined || (criteria.after !== undefined && after === undefined)) return Promise.resolve([]);
    const tree = this.source.snapshots().find((s) => s.id === productId);
    return Promise.resolve(tree === undefined ? [] : topicPageOf(productId, tree.topics, { limit: criteria.limit, ...(after === undefined ? {} : { after }) }));
  }
}
