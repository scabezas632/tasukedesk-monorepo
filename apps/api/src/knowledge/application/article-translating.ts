import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ArticleArchivedError, ArticleNotPublishedError, ArticleWithoutChangesError, InvalidArticleError } from '../domain/article.errors.js';
import type { TranslationContent } from '../domain/article-translation.js';
import type { Article, ArticleLanguage } from '../domain/article.js';
import { ArticleChange } from './article-writing.js';
import type { ArticleCommand, DecidedChange } from './article-writing.js';

/** A change to one language of an article that is not its original one (ADR-0172 §4). Somebody who changes the original at the same time does not make it stale. */
export interface ArticleTranslationCommand extends ArticleCommand {
  readonly language: ArticleLanguage;
}

/** One that says which publication of the original the caller had in front (`published.number`). */
export interface ArticleTranslationOfCommand extends ArticleTranslationCommand {
  readonly original: number;
}

export interface SaveArticleTranslationCommand extends ArticleTranslationCommand {
  readonly content: TranslationContent;
}

export interface PublishArticleTranslationCommand extends ArticleTranslationOfCommand {
  /** The change matters to who had completed the article in this language (ADR-0172 §5). */
  readonly changeMatters?: boolean | undefined;
}

/** An author writes the article in another language, or goes on with it. */
export class SaveArticleTranslation extends ArticleChange<SaveArticleTranslationCommand, InvalidArticleError | ArticleArchivedError> {
  protected readonly needed = 'AUTHOR';

  protected decide(article: Article, { language, content }: SaveArticleTranslationCommand, ctx: DomainContext): Result<void, InvalidArticleError | ArticleArchivedError> {
    return article.saveTranslation(language, content, ctx);
  }

  protected override check(change: DecidedChange): Promise<Result<void, InvalidArticleError>> {
    return this.takeFiles(change);
  }
}

export class DiscardArticleTranslation extends ArticleChange<ArticleTranslationCommand, ArticleArchivedError | ArticleWithoutChangesError> {
  protected readonly needed = 'AUTHOR';

  protected decide(article: Article, { language }: ArticleTranslationCommand, ctx: DomainContext): Result<void, ArticleArchivedError | ArticleWithoutChangesError> {
    return article.discardTranslation(language, ctx);
  }

  protected override check(change: DecidedChange): Promise<Result<void, never>> {
    return this.keepFiles(change);
  }
}

/** An editor shows it to the customers who read in that language, and the version is kept for good, as those of the original. */
export class PublishArticleTranslation extends ArticleChange<PublishArticleTranslationCommand, InvalidArticleError | ArticleNotPublishedError | ArticleWithoutChangesError> {
  protected readonly needed = 'EDITOR';

  protected decide(article: Article, { language, original, changeMatters }: PublishArticleTranslationCommand, ctx: DomainContext): Result<void, InvalidArticleError | ArticleNotPublishedError | ArticleWithoutChangesError> {
    return article.publishTranslation(language, { original, changeMatters }, ctx);
  }

  protected override check(change: DecidedChange): Promise<Result<void, InvalidArticleError>> {
    return this.takeFiles(change);
  }

  protected override saved(change: DecidedChange): Promise<void> {
    return this.keepVersion(change);
  }
}

/** «Sigue al día»: whoever publishes says that the change of the original leaves this language as it is. */
export class ConfirmArticleTranslation extends ArticleChange<ArticleTranslationOfCommand, ArticleNotPublishedError> {
  protected readonly needed = 'EDITOR';

  protected decide(article: Article, { language, original }: ArticleTranslationOfCommand, ctx: DomainContext): Result<void, ArticleNotPublishedError> {
    return article.confirmTranslation(language, { original }, ctx);
  }
}

export class WithdrawArticleTranslation extends ArticleChange<ArticleTranslationCommand, ArticleNotPublishedError> {
  protected readonly needed = 'EDITOR';

  protected decide(article: Article, { language }: ArticleTranslationCommand, ctx: DomainContext): Result<void, ArticleNotPublishedError> {
    return article.withdrawTranslation(language, ctx);
  }
}
