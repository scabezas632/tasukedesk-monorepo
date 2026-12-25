import type { SuggestableArticle } from '../../domain/article.repository.js';
import type { ArticleLanguage } from '../../domain/article.js';

export interface ArticleSearchText {
  /** Those the caller may read: the search asks nothing about who looks. */
  readonly productIds: readonly string[];
  /** What the customer wrote. It is written nowhere: neither in a store, a log nor a trace. */
  readonly text: string;
  /** That of the page, which settles a tie. */
  readonly language?: ArticleLanguage | undefined;
  readonly at: Date;
}

/** ADR-0170 §11: the search of the academy, behind a port of its own so that an engine may take its place. */
export interface ArticleSearch {
  /** The articles these products publish now that say what is looked for, the ones that say the most of it first. */
  find(query: ArticleSearchText): Promise<readonly SuggestableArticle[]>;
}
