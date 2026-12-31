import type { ArticleRepository, SuggestableArticle } from '../domain/article.repository.js';
import type { ArticleLanguage } from '../domain/article.js';
import { articleTermsOf } from '../domain/article-terms.js';
import type { ArticleTerms, TermsOfArticle } from '../domain/article-terms.js';
import { publishedTextsOf } from '../domain/reading-language.js';
import type { PublishedHead } from '../domain/reading-language.js';
import { PublishedTextIndex, textKeyOf } from './published-text-index.js';

/** Some 70 MB. A product of as many articles as it may have fits whole while they have a thousand different words each: one that did not would be read again at every pause of whoever writes. */
const MAX_KEPT_TERMS = 1_000_000;

type IndexedArticle = PublishedHead & Pick<SuggestableArticle, 'id' | 'translations'>;

/**
 * ADR-0170 §4: the words of the published articles, in the memory of the API. The search never reaches the database, which may write a slow query in its log with the words in it: what a
 * customer has not sent stays here. Its caller has read which articles the customer may see; this never says of one that exists.
 */
export class ArticleTermIndex {
  private readonly texts: PublishedTextIndex<{ readonly terms: ArticleTerms; readonly captionsId: string | null }>;

  constructor(articles: Pick<ArticleRepository, 'publishedContents'>, max = MAX_KEPT_TERMS) {
    this.texts = new PublishedTextIndex(articles, { read: (content) => ({ terms: articleTermsOf(content), captionsId: content.captionsId }), sizeOf: ({ terms }) => terms.size, max });
  }

  /** The words of each of these articles, in each language it is published in (ADR-0172 §9). A text that is published again meanwhile is left out. */
  async termsOf(productId: string, articles: readonly IndexedArticle[]): Promise<TermsOfArticle> {
    return (await this.saidBy(productId, articles)).termsOf;
  }

  /** The same with the subtitles that each of them names in each language, which the text of the publication says too. */
  async saidBy(productId: string, articles: readonly IndexedArticle[]): Promise<{ readonly termsOf: TermsOfArticle; readonly captionsOf: (id: string, language: ArticleLanguage) => string | null }> {
    const numbers = new Map(articles.map((article) => [article.id, publishedTextsOf(article)]));
    const found = await this.texts.find([productId], [...numbers].flatMap(([id, texts]) => texts.map(({ number }) => ({ id, number }))));
    const saidIn = (id: string, language: ArticleLanguage) => {
      const text = numbers.get(id)?.find((one) => one.language === language);
      return text === undefined ? undefined : found.get(textKeyOf({ id, number: text.number }));
    };
    return { termsOf: (id, language) => saidIn(id, language)?.terms, captionsOf: (id, language) => saidIn(id, language)?.captionsId ?? null };
  }
}
