import type { SuggestableArticle } from './article.repository.js';
import { ArticleReviewState, reviewStateOf } from './article-review.js';
import { leadingWeight, rarityOf, TermWeight } from './article-terms.js';
import type { ArticleTerms } from './article-terms.js';
import type { ArticleLanguage } from './article.js';

/** ADR-0170 §4: how many articles a customer is offered before they send a request. */
export const MAX_SUGGESTIONS = 3;
/** What an article of another topic has to say of what the customer writes: a word in its title or summary, or two in its text. */
const ENOUGH = TermWeight.SUMMARY;

export interface SuggestionQuery {
  /** What the customers of the product read now. */
  readonly articles: readonly SuggestableArticle[];
  readonly topics: ReadonlyArray<{ readonly id: string; readonly parentTopicId: string | null }>;
  readonly topicId?: string | undefined;
  /** `termsOf` what the customer has written so far. */
  readonly terms: readonly string[];
  readonly articleTerms: (articleId: string) => ArticleTerms | undefined;
  readonly language?: ArticleLanguage | undefined;
  readonly at: Date;
}

/** How far each topic that contains the chosen one is from it, itself included. */
function distancesFrom(topicId: string | undefined, topics: SuggestionQuery['topics']): ReadonlyMap<string, number> {
  const parents = new Map(topics.map((topic) => [topic.id, topic.parentTopicId]));
  const distances = new Map<string, number>();
  for (let id = topicId ?? null; id !== null && parents.has(id) && !distances.has(id); id = parents.get(id) ?? null) distances.set(id, distances.size);
  return distances;
}

/**
 * ADR-0170 §4: at most three articles for a request that is being written. Those of the chosen topic and of the ones above it always go first, and what the customer writes orders them; the
 * rest of the product comes after, and only when it says enough of what they write. An article whose review passed is not offered (§3). Pure: what the customer writes goes no further.
 */
export function suggestArticles({ articles, topics, topicId, terms, articleTerms, language, at }: SuggestionQuery): readonly SuggestableArticle[] {
  const distances = distancesFrom(topicId, topics);
  const offered = articles.filter((article) => reviewStateOf(article.reviewOn, at) !== ArticleReviewState.OVERDUE);
  const words = new Map(terms.length === 0 ? [] : offered.map((article) => [article.id, articleTerms(article.id)]));
  const rarity = new Map(terms.map((term) => [term, rarityOf(offered.length, offered.filter((article) => leadingWeight(words.get(article.id), term) > 0).length)]));
  return offered
    .map((article) => {
      const said = terms.map((term) => [term, leadingWeight(words.get(article.id), term)] as const);
      return {
        article,
        distance: Math.min(...article.topicIds.map((id) => distances.get(id) ?? Infinity)),
        enough: said.reduce((sum, [, weight]) => sum + weight, 0) >= ENOUGH,
        score: said.reduce((sum, [term, weight]) => sum + weight * (rarity.get(term) ?? 0), 0),
      };
    })
    .filter(({ distance, enough }) => distance < Infinity || enough)
    .sort(
      (a, b) =>
        Number(b.distance < Infinity) - Number(a.distance < Infinity) ||
        b.score - a.score ||
        Number(b.article.language === language) - Number(a.article.language === language) ||
        (a.distance === b.distance ? 0 : a.distance - b.distance) || // two that are infinitely far are as far
        b.article.publishedAt.getTime() - a.article.publishedAt.getTime() ||
        (a.article.id < b.article.id ? 1 : -1),
    )
    .slice(0, MAX_SUGGESTIONS)
    .map(({ article }) => article);
}
