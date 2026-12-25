import type { ArticleIndicator, ArticleTally, TicketTopicCount, Topic } from '@tasuke/sdk';
import { topicPath } from './topic-tree';

/** ADR-0170 §4: of those who answered «¿Resolvió tu consulta?», the percentage that said yes; `null` while nobody has. */
export function resolvedPercent({ resolved, unresolved }: Pick<ArticleTally, 'resolved' | 'unresolved'>): number | null {
  const answered = resolved + unresolved;
  return answered === 0 ? null : Math.round((100 * resolved) / answered);
}

/** Who opened it and left without answering: counted apart, never as resolved. */
export const unanswered = ({ opened, resolved, unresolved }: Pick<ArticleTally, 'opened' | 'resolved' | 'unresolved'>): number => Math.max(0, opened - resolved - unresolved);

export const MAX_UNCOVERED_TOPICS = 10;
export interface UncoveredTopic {
  readonly id: string;
  readonly path: readonly string[];
  readonly count: number;
  readonly capped: boolean;
}

/**
 * ADR-0170 §4: the topics with the most tickets that have no published article of their own, in the order of the counts. A topic is not covered by the article of the one above it: the
 * customer who chooses it is offered that one, and nothing about their case. An archived topic can be given no article, so it is not missing one.
 */
export function uncoveredTopics(counts: readonly TicketTopicCount[], topics: readonly Topic[], articles: readonly Pick<ArticleIndicator, 'topicIds'>[]): UncoveredTopic[] {
  const covered = new Set(articles.flatMap(({ topicIds }) => topicIds));
  const open = new Set(topics.flatMap((topic) => (topic.archived || covered.has(topic.id) ? [] : [topic.id])));
  return counts
    .flatMap(({ topicId, count, capped }) => (topicId !== null && open.has(topicId) ? [{ id: topicId, path: topicPath(topics, topicId) ?? [], count, capped }] : []))
    .slice(0, MAX_UNCOVERED_TOPICS);
}
