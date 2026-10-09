import { topicDepths } from '../../domain/topic-tree.js';
import type { TopicSnapshot } from '../../domain/topic-tree.js';
import type { TopicListCriteria, TopicRow } from './topic.reader.js';

/**
 * A page of the topics of one product, cut from its whole tree: the rows with ids older than `after`, newest first, at most `limit`. Both readers share it, so the depth
 * and the order are computed once. `after` must already be canonical. Throws (an invariant, not an outcome) on a list that is not a tree.
 */
/** Every ACTIVE topic of a product's tree, with its depth, in no particular order. The same corruption check as a page. */
export function activeTopicsOf(productId: string, topics: readonly TopicSnapshot[]): TopicRow[] {
  return topicPageOf(productId, topics, { limit: topics.length }).filter((row) => !row.archived);
}

export function topicPageOf(productId: string, topics: readonly TopicSnapshot[], criteria: Pick<TopicListCriteria, 'limit'> & { readonly after?: string }): TopicRow[] {
  // A stored tree whose depths cannot be computed (a cycle, a parent outside it) is corruption, never something to show as roots: it fails here and the request answers 500,
  // logged by the exception filter. The message names the rule and no topic (golden rule 7).
  const depths = topicDepths(topics);
  if (depths === undefined) throw new Error('The topic tree of the product cannot be read as a tree: a cycle or a parent outside it');
  return topics
    .filter((t) => criteria.after === undefined || t.id < criteria.after)
    .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    .slice(0, criteria.limit)
    .map((t) => ({ id: t.id, productId, parentTopicId: t.parentTopicId, depth: depths.get(t.id) ?? 0, name: t.name, archived: t.archived }));
}
