import type { SuggestableArticle } from './article.repository.js';
import { MAX_FOUND_ARTICLES } from './article-search.js';
import { ArticleReviewState, reviewStateOf } from './article-review.js';
import { byTitle, distanceTo, distancesFrom } from './topic-shelves.js';
import type { BrowsedTopic } from './topic-shelves.js';

export interface ReplyArticlesQuery {
  /** What the customers of the product read now. */
  readonly articles: readonly SuggestableArticle[];
  readonly topics: ReadonlyArray<Pick<BrowsedTopic, 'id' | 'parentTopicId'>>;
  /** That of the ticket, when it has one. */
  readonly topicId?: string | undefined;
  readonly at: Date;
}

/**
 * ADR-0170 §4: what an agent is offered to put in a reply before looking for anything: the articles of the topic of the ticket and of those that contain it, the nearest first, and then the
 * others, by title. What was not reviewed in time is for the end (§3).
 */
export function articlesForReply({ articles, topics, topicId, at }: ReplyArticlesQuery): ReadonlyArray<{ readonly article: SuggestableArticle; readonly matchesTopic: boolean }> {
  const distances = distancesFrom(topicId, topics);
  return articles
    .map((article) => ({ article, distance: distanceTo(article, distances), overdue: reviewStateOf(article.reviewOn, at) === ArticleReviewState.OVERDUE }))
    .sort((a, b) => Number(a.overdue) - Number(b.overdue) || (a.distance === b.distance ? 0 : a.distance - b.distance) || byTitle(a.article, b.article))
    .slice(0, MAX_FOUND_ARTICLES)
    .map(({ article, distance }) => ({ article, matchesTopic: distance < Infinity }));
}
