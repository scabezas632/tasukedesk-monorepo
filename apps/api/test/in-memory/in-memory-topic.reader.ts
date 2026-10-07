import type { TopicListCriteria, TopicReader, TopicRow } from '../../src/products/application/ports/topic.reader.js';
import type { TopicSnapshot } from '../../src/products/domain/topic.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';

const rowOf = (s: TopicSnapshot): TopicRow => ({ id: s.id, productId: s.productId, name: s.name, archived: s.archived });

/** Same contract as the Mongo reader, over the rows of an in-memory repository. */
export class InMemoryTopicReader implements TopicReader {
  constructor(private readonly source: { snapshots(): TopicSnapshot[] }) {}

  page(criteria: TopicListCriteria): Promise<readonly TopicRow[]> {
    const productId = canonicalUuid(criteria.productId);
    const after = criteria.after === undefined ? undefined : canonicalUuid(criteria.after);
    if (productId === undefined || (criteria.after !== undefined && after === undefined)) return Promise.resolve([]);
    const rows = this.source
      .snapshots()
      .filter((s) => s.productId === productId)
      .filter((s) => after === undefined || s.id < after)
      .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      .slice(0, criteria.limit);
    return Promise.resolve(rows.map(rowOf));
  }
}
