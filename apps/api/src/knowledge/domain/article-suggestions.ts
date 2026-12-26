import type { SuggestableArticle } from './article.repository.js';
import { ArticleReviewState, reviewStateOf } from './article-review.js';
import { leadingWeight, rarityOf, TermWeight } from './article-terms.js';
import type { TermsOfArticle } from './article-terms.js';
import type { ArticleLanguage } from './article.js';
import { publishedTextsOf } from './reading-language.js';
import { distanceTo, distancesFrom } from './topic-shelves.js';
import type { BrowsedTopic } from './topic-shelves.js';

/** ADR-0170 §4: how many articles a customer is offered before they send a request. */
export const MAX_SUGGESTIONS = 3;
/** What an article of another topic has to say of what the customer writes: a word in its title or summary, or two in its text. */
const ENOUGH = TermWeight.SUMMARY;

export interface SuggestionQuery {
  /** What the customers of the product read now. */
  readonly articles: readonly SuggestableArticle[];
  readonly topics: ReadonlyArray<Pick<BrowsedTopic, 'id' | 'parentTopicId'>>;
  readonly topicId?: string | undefined;
  /** `termsOf` what the customer has written so far. */
  readonly terms: readonly string[];
  readonly articleTerms: TermsOfArticle;
  /** That of the form. */
  readonly language?: ArticleLanguage | undefined;
  readonly at: Date;
}

/**
 * ADR-0170 §4: at most three articles for a request that is being written. Those of the chosen topic and of the ones above it always go first, and what the customer writes orders them; the
 * rest of the product comes after, and only when it says enough of what they write. An article whose review passed is not offered (§3). It is looked in every
 * language, each article once and by the one that says the most (ADR-0172 §7). Pure: what the customer writes goes no further.
 */
export function suggestArticles({ articles, topics, topicId, terms, articleTerms, language, at }: SuggestionQuery): readonly SuggestableArticle[] {
  const distances = distancesFrom(topicId, topics);
  const offered = articles.filter((article) => reviewStateOf(article.reviewOn, at) !== ArticleReviewState.OVERDUE);
  /** What each article says of each word, in each language it is in. */
  const said = new Map(offered.map((article) => [article.id, publishedTextsOf(article).map(({ language: of }) => {
    const words = terms.length === 0 ? undefined : articleTerms(article.id, of);
    return terms.map((term) => leadingWeight(words, term));
  })]));
  const rarity = terms.map((_, term) => rarityOf(offered.length, offered.filter(({ id }) => said.get(id)?.some((weights) => (weights[term] ?? 0) > 0)).length));
  return offered
    .map((article) => {
      const texts = said.get(article.id) ?? [];
      return {
        article,
        inTheirs: publishedTextsOf(article).some((text) => text.language === language),
        distance: distanceTo(article, distances),
        enough: texts.some((weights) => weights.reduce((sum, weight) => sum + weight, 0) >= ENOUGH),
        score: Math.max(...texts.map((weights) => weights.reduce((sum, weight, term) => sum + weight * (rarity[term] ?? 0), 0))),
      };
    })
    .filter(({ distance, enough }) => distance < Infinity || enough)
    .sort(
      (a, b) =>
        Number(b.distance < Infinity) - Number(a.distance < Infinity) ||
        b.score - a.score ||
        Number(b.inTheirs) - Number(a.inTheirs) ||
        (a.distance === b.distance ? 0 : a.distance - b.distance) || // two that are infinitely far are as far
        b.article.publishedAt.getTime() - a.article.publishedAt.getTime() ||
        (a.article.id < b.article.id ? 1 : -1),
    )
    .slice(0, MAX_SUGGESTIONS)
    .map(({ article }) => article);
}
