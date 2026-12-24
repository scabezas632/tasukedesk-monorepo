import type { ArticleRepository, SuggestableArticle } from '../domain/article.repository.js';
import { articleTermsOf, MAX_ARTICLE_TERMS } from '../domain/article-suggestions.js';
import type { ArticleTerms } from '../domain/article-suggestions.js';
import { MAX_ARTICLES } from '../domain/article.js';

/** The largest product fits whole (some 20 MB): one that did not would be read again from the store at every pause of whoever writes. */
const MAX_KEPT_TERMS = MAX_ARTICLES * MAX_ARTICLE_TERMS;
/** How many texts are read and split at a time, so that a large product never holds the process for long. */
const TEXTS_AT_ONCE = 50;

const keyOf = ({ id, number }: Pick<SuggestableArticle, 'id' | 'number'>): string => `${id}/${number}`;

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

  /** The words of each of these articles, by its id. One that is published again meanwhile is left out. */
  async termsOf(productId: string, articles: ReadonlyArray<Pick<SuggestableArticle, 'id' | 'number'>>): Promise<ReadonlyMap<string, ArticleTerms>> {
    const found = new Map<string, ArticleTerms>();
    const missing = new Map<string, string>();
    for (const article of articles) {
      const key = keyOf(article);
      const terms = this.kept.get(key);
      if (terms === undefined) {
        missing.set(key, article.id);
        continue;
      }
      this.kept.delete(key);
      this.kept.set(key, terms);
      found.set(article.id, terms);
    }
    const ids = [...missing.values()];
    for (let from = 0; from < ids.length; from += TEXTS_AT_ONCE) {
      for (const { content, ...article } of await this.articles.publishedContents(productId, ids.slice(from, from + TEXTS_AT_ONCE))) {
        const terms = articleTermsOf(content);
        this.keep(keyOf(article), terms);
        if (missing.has(keyOf(article))) found.set(article.id, terms);
      }
    }
    return found;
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
