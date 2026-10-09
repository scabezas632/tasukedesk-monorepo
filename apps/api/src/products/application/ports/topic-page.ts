import { topicDepths } from '../../domain/topic-tree.js';
import type { TopicSnapshot } from '../../domain/topic-tree.js';
import type { TopicListCriteria, TopicRow } from './topic.reader.js';

/**
 * A page of the topics of one product, cut from its whole tree: the rows with ids older than `after`, newest first, at most `limit`. Both readers share it, so the depth
 * and the order are computed once. `after` must already be canonical.
 */
export function topicPageOf(productId: string, topics: readonly TopicSnapshot[], criteria: Pick<TopicListCriteria, 'limit'> & { readonly after?: string }): TopicRow[] {
  const depths = topicDepths(topics) ?? new Map<string, number>();
  return topics
    .filter((t) => criteria.after === undefined || t.id < criteria.after)
    .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    .slice(0, criteria.limit)
    .map((t) => ({ id: t.id, productId, parentTopicId: t.parentTopicId, depth: depths.get(t.id) ?? 1, name: t.name, archived: t.archived }));
}
