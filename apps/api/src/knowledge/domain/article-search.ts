import { ArticleReviewState, reviewStateOf } from './article-review.js';
import { lastWordOf, mayBecome, rarityOf, termsOf, TermWeight, wordedAs } from './article-terms.js';
import type { ArticleTerms, TermsOfArticle } from './article-terms.js';
import type { SuggestableArticle } from './article.repository.js';
import type { ArticleLanguage } from './article.js';
import { publishedTextsOf, readIn } from './reading-language.js';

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
  readonly articleTerms: TermsOfArticle;
  /** The one the customer reads in. */
  readonly language?: ArticleLanguage | undefined;
  readonly at: Date;
}

/** A word that is looked for, as an article that was found says it in the language it is offered in. */
export interface FoundWord {
  /** Whether a word of the article is that one. */
  readonly isIt: (term: string) => boolean;
  /** Its text says it, and neither its title nor its summary does. */
  readonly onlyInText: boolean;
}

export interface FoundArticle {
  /** In the language it is offered in. */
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
 * more than one in the text, and one that few articles say more than one they all say. It is looked in every language, each article once and by the one that says the most, and it is told of
 * in the one the customer reads (ADR-0172 §7). Pure: what a customer searches goes no further.
 */
export function searchArticles({ articles, text, articleTerms, language, at }: ArticleSearchQuery): readonly FoundArticle[] {
  const shelf = articles.flatMap((article) => {
    const texts = publishedTextsOf(article).flatMap(({ language: of, title }) => {
      const terms = articleTerms(article.id, of);
      return terms === undefined ? [] : [{ language: of, title, terms }];
    });
    return texts.length === 0 ? [] : [{ article: readIn(article, language), texts }];
  });
  const everyTerms = shelf.flatMap(({ texts }) => texts.map(({ terms }) => terms));
  const sought = soughtIn(text, everyTerms).map(({ isIt, weightIn }) => {
    /** Of each article, in each language it is in. */
    const weights = shelf.map(({ texts }) => texts.map(({ terms }) => weightIn(terms)));
    return { isIt, weights, rarity: rarityOf(shelf.length, weights.filter((inTexts) => inTexts.some((weight) => weight > 0)).length) };
  });
  const isWorded = wordedAs(text);
  return shelf
    .map(({ article, texts }, index) => {
      const weighed = sought.map(({ weights, rarity }) => ({ of: weights[index] ?? [], rarity }));
      const scores = texts.flatMap(({ title }, nth) => {
        const covered = weighed.filter(({ of }) => (of[nth] ?? 0) > 0).length / Math.max(1, sought.length);
        const worded = isWorded(title);
        return covered >= ENOUGH || worded ? [weighed.reduce((sum, { of, rarity }) => sum + (of[nth] ?? 0) * rarity, 0) * covered + (worded ? WORDED : 0)] : [];
      });
      const read = texts.findIndex((one) => one.language === article.language);
      const words = sought.map(({ isIt }, term): FoundWord => {
        const weight = weighed[term]?.of[read] ?? 0;
        return { isIt, onlyInText: weight > 0 && weight <= TermWeight.TEXT };
      });
      return { article, words, found: scores.length > 0, score: Math.max(0, ...scores) * (reviewStateOf(article.reviewOn, at) === ArticleReviewState.OVERDUE ? OVERDUE : 1) };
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
    .map(({ article, words }) => ({ article, words }));
}
