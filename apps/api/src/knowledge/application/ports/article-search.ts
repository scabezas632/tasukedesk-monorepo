import type { ExcerptPiece, SpokenMoment } from '../../domain/article-excerpt.js';
import type { SuggestableArticle } from '../../domain/article.repository.js';
import type { ArticleLanguage } from '../../domain/article.js';

export interface ArticleSearchText {
  /** Those the caller may read: the search asks nothing about who looks. */
  readonly productIds: readonly string[];
  /** What the customer wrote. It is written nowhere: neither in a store, a log nor a trace. */
  readonly text: string;
  /** The one the customer reads in: every language is looked in, and this one settles a tie and is what the articles are told of in (ADR-0172 §7). */
  readonly language?: ArticleLanguage | undefined;
  readonly at: Date;
}

/** An article that was found, and what it says of what was looked for. */
export interface QuotedArticle {
  readonly article: SuggestableArticle;
  /** Its summary, or a piece of its text. */
  readonly excerpt: readonly ExcerptPiece[];
  /** When its video says what its title and its summary do not (ADR-0187); `null` when it does not. */
  readonly moment: SpokenMoment | null;
}

/** ADR-0170 §11: the search of the academy, behind a port of its own so that an engine may take its place. */
export interface ArticleSearch {
  /** The articles these products publish now that say what is looked for, the ones that say the most of it first. */
  find(query: ArticleSearchText): Promise<readonly SuggestableArticle[]>;
  /** The same ones, for whoever is to choose among them by what they say. */
  quote(query: ArticleSearchText): Promise<readonly QuotedArticle[]>;
}
