import type { ArticleRepository, SuggestableArticle } from '../domain/article.repository.js';
import { articleTermsOf } from '../domain/article-terms.js';
import type { ArticleTerms, TermsOfArticle } from '../domain/article-terms.js';
import { publishedTextsOf } from '../domain/reading-language.js';
import type { PublishedHead } from '../domain/reading-language.js';

/** Some 70 MB. A product of as many articles as it may have fits whole while they have a thousand different words each: one that did not would be read again at every pause of whoever writes. */
const MAX_KEPT_TERMS = 1_000_000;
/** How many texts are read and split at a time, so that a large product never holds the process for long. */
const TEXTS_AT_ONCE = 50;

const keyOf = ({ id, number }: { readonly id: string } & Pick<PublishedHead, 'number'>): string => `${id}/${number}`; // whatever its language: no two texts of an article have the same number

/**
 * ADR-0170 §4: the words of the published articles, in the memory of the API. The search never reaches the database, which may write a slow query in its log with the words in it: what a
 * customer has not sent stays here. What an article says never changes under the same publication, so nothing has to be told when one is published again, archived or deleted: its words
 * stop being asked for, and the least recently used leave first. Its caller has read which articles the customer may see; this never says of one that exists.
 */
export class ArticleTermIndex {
  /** In order of use, the last used at the end. */
  private readonly kept = new Map<string, ArticleTerms>();
  private size = 0;

  constructor(
    private readonly articles: Pick<ArticleRepository, 'publishedContents'>,
    private readonly maxTerms = MAX_KEPT_TERMS,
  ) {}

  /** The words of each of these articles, in each language it is published in (ADR-0172 §9). A text that is published again meanwhile is left out. */
  async termsOf(productId: string, articles: ReadonlyArray<PublishedHead & Pick<SuggestableArticle, 'id' | 'translations'>>): Promise<TermsOfArticle> {
    const found = new Map<string, ArticleTerms>();
    const missing = new Map<string, string>();
    for (const article of articles) {
      for (const { number } of publishedTextsOf(article)) {
        const key = keyOf({ id: article.id, number });
        const terms = this.kept.get(key);
        if (terms === undefined) {
          missing.set(key, article.id);
          continue;
        }
        this.kept.delete(key);
        this.kept.set(key, terms);
        found.set(key, terms);
      }
    }
    const ids = [...new Set(missing.values())];
    for (let from = 0; from < ids.length; from += TEXTS_AT_ONCE) {
      for (const { content, ...text } of await this.articles.publishedContents(productId, ids.slice(from, from + TEXTS_AT_ONCE))) {
        const key = keyOf(text);
        const kept = this.kept.get(key); // the one of its languages that did not change, or one that somebody who asked at once has read already
        const terms = kept ?? articleTermsOf(content);
        if (kept === undefined) this.keep(key, terms);
        if (missing.has(key)) found.set(key, terms);
      }
    }
    const numbers = new Map(articles.map((article) => [article.id, publishedTextsOf(article)]));
    return (id, language) => {
      const text = numbers.get(id)?.find((one) => one.language === language);
      return text === undefined ? undefined : found.get(keyOf({ id, number: text.number }));
    };
  }

  private keep(key: string, terms: ArticleTerms): void {
    this.size += terms.size - (this.kept.get(key)?.size ?? 0);
    this.kept.delete(key);
    this.kept.set(key, terms);
    for (const [oldest, { size }] of this.kept) {
      if (this.size <= this.maxTerms) return;
      this.kept.delete(oldest);
      this.size -= size;
    }
  }
}
