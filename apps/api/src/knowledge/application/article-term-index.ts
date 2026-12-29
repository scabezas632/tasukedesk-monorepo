import type { ArticleRepository, SuggestableArticle } from '../domain/article.repository.js';
import { articleTermsOf } from '../domain/article-terms.js';
import type { ArticleTerms, TermsOfArticle } from '../domain/article-terms.js';
import { publishedTextsOf } from '../domain/reading-language.js';
import type { PublishedHead } from '../domain/reading-language.js';
import { PublishedTextIndex, textKeyOf } from './published-text-index.js';

/** Some 70 MB. A product of as many articles as it may have fits whole while they have a thousand different words each: one that did not would be read again at every pause of whoever writes. */
const MAX_KEPT_TERMS = 1_000_000;

/**
 * ADR-0170 §4: the words of the published articles, in the memory of the API. The search never reaches the database, which may write a slow query in its log with the words in it: what a
 * customer has not sent stays here. Its caller has read which articles the customer may see; this never says of one that exists.
 */
export class ArticleTermIndex {
  private readonly texts: PublishedTextIndex<ArticleTerms>;

  constructor(articles: Pick<ArticleRepository, 'publishedContents'>, max = MAX_KEPT_TERMS) {
    this.texts = new PublishedTextIndex(articles, { read: articleTermsOf, sizeOf: ({ size }) => size, max });
  }

  /** The words of each of these articles, in each language it is published in (ADR-0172 §9). A text that is published again meanwhile is left out. */
  async termsOf(productId: string, articles: ReadonlyArray<PublishedHead & Pick<SuggestableArticle, 'id' | 'translations'>>): Promise<TermsOfArticle> {
    const numbers = new Map(articles.map((article) => [article.id, publishedTextsOf(article)]));
    const found = await this.texts.find([productId], [...numbers].flatMap(([id, texts]) => texts.map(({ number }) => ({ id, number }))));
    return (id, language) => {
      const text = numbers.get(id)?.find((one) => one.language === language);
      return text === undefined ? undefined : found.get(textKeyOf({ id, number: text.number }));
    };
  }
}
