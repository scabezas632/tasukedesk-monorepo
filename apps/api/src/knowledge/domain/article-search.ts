import { ArticleReviewState, reviewStateOf } from './article-review.js';
import { lastWordOf, mayBecome, rarityOf, termsOf, TermWeight, wordedAs } from './article-terms.js';
import type { ArticleTerms } from './article-terms.js';
import type { SuggestableArticle } from './article.repository.js';
import type { ArticleLanguage } from './article.js';

/** Bounds ADR-0170 does not fix: how many articles a search finds, and how much of what is looked for one has to say. */
export const MAX_FOUND_ARTICLES = 20;
const ENOUGH = 0.5;
/** What a title adds by having every word as it was written: little next to a word that says something, and enough to be found by the common ones alone. */
const WORDED = 1;
/** ADR-0170 §3: what an article is worth once its review passed, so that it goes down. */
const OVERDUE = 0.5;

export interface ArticleSearchQuery {
  /** What the customer reads now. */
  readonly articles: readonly SuggestableArticle[];
  readonly text: string;
  readonly articleTerms: (articleId: string) => ArticleTerms | undefined;
  /** That of the page. */
  readonly language?: ArticleLanguage | undefined;
  readonly at: Date;
}

/** A word that is looked for, as an article that was found says it. */
export interface FoundWord {
  /** Whether a word of the article is that one. */
  readonly isIt: (term: string) => boolean;
  /** Its text says it, and neither its title nor its summary does. */
  readonly onlyInText: boolean;
}

export interface FoundArticle {
  readonly article: SuggestableArticle;
  /** Each word that was looked for. */
  readonly words: readonly FoundWord[];
}

/** One of the words that are looked for: whether a word of an article is that one, and how much an article says of it. */
interface Sought {
  readonly isIt: (term: string) => boolean;
  readonly weightIn: (terms: ArticleTerms) => number;
}

/** What is looked for. The last word may still be being written: when no article has it as it is, it stands for those it may become, and a common one («esta») counts only if there are any. */
function soughtIn(text: string, said: readonly ArticleTerms[]): readonly Sought[] {
  const isSaid = (term: string): boolean => said.some((terms) => terms.has(term));
  const exact = (term: string): Sought => ({ isIt: (said) => said === term, weightIn: (terms) => terms.get(term) ?? 0 });
  const last = lastWordOf(text) ?? '';
  const [lastTerm] = termsOf(last);
  if (lastTerm !== undefined && isSaid(lastTerm)) return termsOf(text).map(exact);
  const becomes = mayBecome(last);
  const unfinished: Sought = {
    isIt: becomes,
    weightIn: (terms) => {
      let most = 0;
      for (const [term, weight] of terms) if (weight > most && becomes(term)) most = weight;
      return most;
    },
  };
  const others = termsOf(text).filter((term) => term !== lastTerm).map(exact);
  return lastTerm !== undefined || said.some((terms) => unfinished.weightIn(terms) > 0) ? [...others, unfinished] : others;
}

/**
 * ADR-0170 §3, §8, §11: the articles that say at least half of what is looked for, or whose title has it as it is written, the ones that say the most of it first: a word in the title counts
 * more than one in the text, and one that few articles say more than one they all say. Pure: what a customer searches goes no further.
 */
export function searchArticles({ articles, text, articleTerms, language, at }: ArticleSearchQuery): readonly FoundArticle[] {
  const shelf = articles.flatMap((article) => {
    const terms = articleTerms(article.id);
    return terms === undefined ? [] : [{ article, terms }];
  });
  const sought = soughtIn(text, shelf.map(({ terms }) => terms)).map(({ isIt, weightIn }) => {
    const weights = shelf.map(({ terms }) => weightIn(terms));
    return { isIt, weights, rarity: rarityOf(shelf.length, weights.filter((weight) => weight > 0).length) };
  });
  const wordsOf = (index: number): readonly FoundWord[] => sought.map(({ isIt, weights }) => ({ isIt, onlyInText: (weights[index] ?? 0) > 0 && (weights[index] ?? 0) <= TermWeight.TEXT }));
  const isWorded = wordedAs(text);
  return shelf
    .map(({ article }, index) => {
      const covered = sought.filter(({ weights }) => (weights[index] ?? 0) > 0).length / Math.max(1, sought.length);
      const worded = isWorded(article.title);
      const said = sought.reduce((sum, { weights, rarity }) => sum + (weights[index] ?? 0) * rarity, 0) * covered + (worded ? WORDED : 0);
      return { article, index, found: covered >= ENOUGH || worded, score: said * (reviewStateOf(article.reviewOn, at) === ArticleReviewState.OVERDUE ? OVERDUE : 1) };
    })
    .filter(({ found }) => found)
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(b.article.language === language) - Number(a.article.language === language) ||
        a.article.title.length - b.article.title.length || // the one whose title says little else
        (a.article.id < b.article.id ? -1 : 1),
    )
    .slice(0, MAX_FOUND_ARTICLES)
    .map(({ article, index }) => ({ article, words: wordsOf(index) }));
}
