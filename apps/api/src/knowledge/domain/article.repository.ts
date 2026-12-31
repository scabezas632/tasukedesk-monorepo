import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { ArticleFileKind } from './article-file.js';
import type { ReviewDay } from './article-review.js';
import type { ArticleTranslation, PublishedTranslation, TranslationContent } from './article-translation.js';
import type { Article, ArticleContent, ArticleLanguage, ArticleSnapshot, PublishedArticle } from './article.js';

/** What a list says of a content: everything but its text and the subtitles of its video. */
export type ArticleHead = Omit<ArticleContent, 'text' | 'captionsId' | 'audioId' | 'screen'>;

/** A translation in the list of the articles: where it is, and nothing of what it says. */
export interface ArticleTranslationRow extends Pick<ArticleTranslation, 'language' | 'basedOn'> {
  readonly hasDraft: boolean;
  readonly published: Pick<PublishedTranslation, 'number'> | null;
}

/** An article in the list of its product: its texts are not read. */
export interface ArticleListRow extends Pick<ArticleSnapshot, 'id' | 'productId' | 'status' | 'ownerId' | 'reviewOn' | 'updatedAt' | 'updatedBy'> {
  readonly draft: ArticleHead | null;
  readonly published: (Omit<PublishedArticle, 'content'> & { readonly content: ArticleHead }) | null;
  readonly translations: readonly ArticleTranslationRow[];
}

/** What the customers read now of an article in another language, without its text. `mattersSince`: as in the article, for who completed it in this language (ADR-0172 §5). */
export interface SuggestableTranslation extends Pick<TranslationContent, 'title' | 'summary'>, Pick<ArticleTranslation, 'language' | 'mattersSince'> {
  readonly number: number;
}

/** An article the customers read now, as it is offered to them (ADR-0170 §4): what is published of it, without its text. */
export interface SuggestableArticle extends ArticleHead {
  readonly id: string;
  /** Which publication it is: what an article says never changes under the same number. */
  readonly number: number;
  /** Its last publication with a change that matters to who had completed it, 0 for none (ADR-0170 §5). */
  readonly mattersSince: number;
  readonly publishedAt: Date;
  readonly reviewOn: ReviewDay;
  /** The other languages it is published in (ADR-0172 §1). */
  readonly translations: readonly SuggestableTranslation[];
}

/** A text the customers read, in one of the languages of its article. No two of an article have the same number. */
export interface PublishedText extends Pick<SuggestableArticle, 'id' | 'number'> {
  readonly language: ArticleLanguage;
  /** `captionsId`: the subtitles in this language, which may be of a video the article had before (ADR-0179 §5). */
  readonly content: Pick<TranslationContent, 'title' | 'summary' | 'text' | 'captionsId'>;
}

/** The `articles` collection (ADR-0170 §1), in the organization of the context. */
export interface ArticleRepository {
  /** Any letter case of the id finds it; a value that is not an id finds nothing. */
  findById(id: string): Promise<Option<Article>>;
  /** Writes the article with its events (ADR-0021), conditional on the version it was loaded with: a stale write is `Err(ConcurrencyError)` and writes nothing. */
  save(article: Article): Promise<Result<void, ConcurrencyError>>;
  /** How many articles the product keeps, archived ones included. */
  countByProduct(productId: string): Promise<number>;
  /** The articles of the product, archived ones included, the last changed first. */
  listByProduct(productId: string): Promise<readonly ArticleListRow[]>;
  /** The articles of the product that are published now, in no order. Their texts are not read. */
  listPublished(productId: string): Promise<readonly SuggestableArticle[]>;
  /** What is published now of these articles, with its text, in every language it is in. One that is not published, or not of the product, is left out. */
  publishedContents(productId: string, articleIds: readonly string[]): Promise<readonly PublishedText[]>;
  /** ADR-0115 §2: the articles of the product that name the topic, in the draft or in what is published, archived ones included. */
  idsNamingTopic(productId: string, topicId: string): Promise<readonly string[]>;
  /** Whether an article of the product that is published now shows the file, in any language: what lets somebody who only reads see it. */
  publishesFile(productId: string, kind: ArticleFileKind, fileId: string): Promise<boolean>;
  /** Of these files, those an article of the product names, in the draft or in what is published of any language, archived ones included. */
  filesNamed(productId: string, kind: ArticleFileKind, fileIds: readonly string[]): Promise<readonly string[]>;
}

/** One published version of an article, as it was published, in one of its languages (`content.language`). */
export interface ArticleVersion extends PublishedArticle {
  readonly articleId: string;
  readonly productId: string;
}

/** The `article_versions` collection: every version that was ever published (ADR-0170 §1). Only added to; a deleted product takes them with it. */
export interface ArticleVersionRepository {
  /** Joins the unit of work it is called in, so a publication and its version are written together. */
  add(version: ArticleVersion): Promise<void>;
  /** The versions of the article without their contents' texts, the last one first. */
  listOf(articleId: string): Promise<ReadonlyArray<Omit<ArticleVersion, 'content'> & { readonly content: ArticleHead }>>;
  find(articleId: string, number: number): Promise<Option<ArticleVersion>>;
  /** Of these files, those a kept version of the product names. */
  filesNamed(productId: string, kind: ArticleFileKind, fileIds: readonly string[]): Promise<readonly string[]>;
}
