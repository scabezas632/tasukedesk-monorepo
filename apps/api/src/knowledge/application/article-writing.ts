import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ArticleLimitReachedError, ArticleNotAllowedError, InvalidArticleError } from '../domain/article.errors.js';
import type { ArticleArchivedError, ArticleFieldReason, ArticleNotArchivedError, ArticleWithoutChangesError } from '../domain/article.errors.js';
import { ARTICLE_FILE_KINDS } from '../domain/article-file.js';
import type { ArticleFile, ArticleFileKind } from '../domain/article-file.js';
import type { ArticleFileRepository } from '../domain/article-file.repository.js';
import type { ArticleRepository, ArticleVersionRepository } from '../domain/article.repository.js';
import { Article, MAX_ARTICLES } from '../domain/article.js';
import type { ArticleDraft, ArticleFileIds, ArticleLanguage } from '../domain/article.js';
import type { KnowledgeAccess, KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import { loadArticle } from './load-article.js';
import type { ArticleAccessError } from './load-article.js';
import type { KnowledgeAuthorDirectory } from './ports/knowledge-author.directory.js';
import type { KnowledgeProductDirectory } from './ports/knowledge-product.directory.js';
import type { KnowledgeTopicDirectory } from './ports/knowledge-topic.directory.js';

export interface ArticleWritingDeps {
  readonly articles: ArticleRepository;
  readonly versions: ArticleVersionRepository;
  /** Of each kind, what an article names by id (ADR-0170 §1). */
  readonly files: Readonly<Record<ArticleFileKind, Pick<ArticleFileRepository<ArticleFile>, 'use'>>>;
  readonly topics: KnowledgeTopicDirectory;
  /** Who may be in charge of an article (ADR-0170 §3). */
  readonly authors: KnowledgeAuthorDirectory;
  /** Whether the product exists in the organization: a role naming a product is not proof of it. */
  readonly products: KnowledgeProductDirectory;
  readonly policy: KnowledgeAccessPolicy;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

export interface CreateArticleCommand {
  readonly actor: ActorRef;
  /** The caller's text. */
  readonly productId: string;
  readonly content: ArticleDraft;
  readonly correlationId?: string | undefined;
}

export interface ArticleCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly articleId: string;
  /** The version the caller read. What they change was changed since: 409, and what they wrote is not saved over what somebody else did (ADR-0170 §1, ADR-0172 §4). */
  readonly expectedVersion: number;
  /** The translation it changes; absent, the original and all that is of the whole article. */
  readonly language?: ArticleLanguage | undefined;
  readonly correlationId?: string | undefined;
}

export interface SaveArticleDraftCommand extends ArticleCommand {
  readonly content: ArticleDraft;
}

export interface PublishArticleCommand extends ArticleCommand {
  /** The change matters: whoever had completed the article is told that it changed since (ADR-0170 §5). */
  readonly changeMatters?: boolean | undefined;
}

/** The version the article is left with: what the next change of the same caller names. */
export interface ArticleSaved {
  readonly version: number;
}

export type CreateArticleError = ArticleNotAllowedError | InvalidArticleError | ArticleLimitReachedError | ConcurrencyError;
export type ArticleChangeError = ArticleAccessError | ConcurrencyError;

/** The topics that are added to an article are active topics of its product; one it already had stays, even archived since. */
async function checkTopics(deps: ArticleWritingDeps, article: Article, before: readonly string[]): Promise<Result<void, InvalidArticleError>> {
  const added = article.topicIds.filter((id) => !before.includes(id));
  if (added.length === 0) return Ok(undefined);
  const active = new Set((await deps.topics.topicsOf(article.productId)).filter((topic) => !topic.archived).map((topic) => topic.id));
  return added.every((id) => active.has(id)) ? Ok(undefined) : Err(new InvalidArticleError('topicIds', 'INVALID'));
}

const NOT_FOUND = { image: 'IMAGE_NOT_FOUND', video: 'VIDEO_NOT_FOUND', captions: 'CAPTIONS_NOT_FOUND' } as const satisfies Record<ArticleFileKind, ArticleFieldReason>;
const NO_FILES: ArticleFileIds = { image: [], video: [], captions: [] };

/**
 * The files an article names are files of its product, and are marked as used in the unit of work that saves it, so the sweep of the unused ones and the save never both win. The ones it
 * named `before` are marked too: a file that was dropped stays for a while, for whoever puts it back.
 */
async function takeFiles(deps: ArticleWritingDeps, article: Article, before: ArticleFileIds, at: Date, language?: ArticleLanguage): Promise<Result<void, InvalidArticleError>> {
  const named = article.fileIdsIn(language);
  for (const kind of ARTICLE_FILE_KINDS) {
    const touched = [...new Set([...named[kind], ...before[kind]])];
    const missing = touched.length === 0 ? [] : await deps.files[kind].use(article.productId, touched, at);
    const gone = named[kind].find((id) => missing.includes(id));
    if (gone !== undefined) {
      if (kind === 'video' && language !== undefined) return Err(new InvalidArticleError('audio', 'AUDIO_NOT_FOUND'));
      if (kind !== 'image') return Err(new InvalidArticleError(kind, NOT_FOUND[kind]));
      return Err(new InvalidArticleError(language === undefined && gone === article.video?.coverId ? 'video' : 'text', NOT_FOUND[kind]));
    }
  }
  return Ok(undefined);
}

/** ADR-0170 §1, §9: a new draft of a product, by whoever writes in it. */
export class CreateArticle {
  constructor(private readonly deps: ArticleWritingDeps) {}

  async execute(command: CreateArticleCommand): Promise<Result<ArticleSaved & { readonly articleId: string }, CreateArticleError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    if (!this.deps.policy.allows(command.actor, productId, 'AUTHOR')) return Err(new ArticleNotAllowedError());
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const created = Article.create({ productId, content: command.content }, ctx);
    if (created.isErr()) return created;
    const article = created.unwrap();
    return this.deps.unitOfWork.run(async (): Promise<Result<ArticleSaved & { readonly articleId: string }, CreateArticleError>> => {
      if ((await this.deps.products.findMany([productId])).length === 0) return Err(new InvalidArticleError('productId', 'INVALID'));
      if ((await this.deps.articles.countByProduct(productId)) >= MAX_ARTICLES) return Err(new ArticleLimitReachedError(MAX_ARTICLES));
      const checked = await checkTopics(this.deps, article, []);
      if (checked.isErr()) return checked;
      const taken = await takeFiles(this.deps, article, NO_FILES, ctx.now);
      if (taken.isErr()) return taken;
      const saved = await this.deps.articles.save(article);
      return saved.isErr() ? saved : Ok({ articleId: article.id, version: article.version + 1 });
    });
  }
}

/** A change that was decided and is not saved yet. */
export interface DecidedChange {
  readonly article: Article;
  /** What the article named before the change, in the language that changes. */
  readonly before: { readonly topicIds: readonly string[]; readonly fileIds: ArticleFileIds };
  readonly at: Date;
  readonly language: ArticleLanguage | undefined;
}

/**
 * The one shape of every change to an article: load it for whoever may make the change, refuse it when it is no longer the one the caller read, let the aggregate decide, check what needs a
 * read, and save it with its events. A change that records nothing saves nothing.
 */
export abstract class ArticleChange<C extends ArticleCommand, E> {
  constructor(protected readonly deps: ArticleWritingDeps) {}

  protected abstract readonly needed: KnowledgeAccess;
  protected abstract decide(article: Article, command: C, ctx: DomainContext): Result<void, E>;

  /** What the change needs read, or marked, outside the article before it is saved. */
  protected check?(change: DecidedChange): Promise<Result<void, E>>;

  /** What else the change writes in the same unit of work, once the article is saved. */
  protected saved?(change: DecidedChange): Promise<void>;

  protected takeFiles({ article, before, at, language }: DecidedChange): Promise<Result<void, InvalidArticleError>> {
    return takeFiles(this.deps, article, before.fileIds, at, language);
  }

  /** The files the draft showed stay for a while too; one that is gone does not keep the draft. */
  protected async keepFiles({ article, before, at }: DecidedChange): Promise<Result<void, never>> {
    for (const kind of ARTICLE_FILE_KINDS) {
      if (before.fileIds[kind].length > 0) await this.deps.files[kind].use(article.productId, before.fileIds[kind], at);
    }
    return Ok(undefined);
  }

  protected async keepVersion({ article, language }: DecidedChange): Promise<void> {
    const published = article.publishedIn(language);
    if (published !== null) await this.deps.versions.add({ articleId: article.id, productId: article.productId, ...published });
  }

  execute(command: C): Promise<Result<ArticleSaved, E | ArticleChangeError>> {
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.deps.unitOfWork.run(async (): Promise<Result<ArticleSaved, E | ArticleChangeError>> => {
      const loaded = await loadArticle(this.deps, command.actor, command.articleId, this.needed);
      if (loaded.isErr()) return loaded;
      const article = loaded.unwrap();
      if (article.changedSince(command.expectedVersion, command.language)) return Err(new ConcurrencyError('Article', article.id));
      const before = { topicIds: article.topicIds, fileIds: article.fileIdsIn(command.language) };
      const decided = this.decide(article, command, ctx);
      if (decided.isErr()) return decided;
      if (article.peekEvents().length === 0) return Ok({ version: article.version });
      const change = { article, before, at: ctx.now, language: command.language };
      const checked = await this.check?.(change);
      if (checked?.isErr()) return checked;
      const written = await this.deps.articles.save(article);
      if (written.isErr()) return written;
      await this.saved?.(change);
      return Ok({ version: article.version + 1 });
    });
  }
}

/** ADR-0170 §1: replaces the draft. The customers go on reading what is published. */
export class SaveArticleDraft extends ArticleChange<SaveArticleDraftCommand, InvalidArticleError | ArticleArchivedError> {
  protected readonly needed = 'AUTHOR';

  protected decide(article: Article, command: SaveArticleDraftCommand, ctx: DomainContext): Result<void, InvalidArticleError | ArticleArchivedError> {
    return article.saveDraft(command.content, ctx);
  }

  protected override async check(change: DecidedChange): Promise<Result<void, InvalidArticleError>> {
    const topics = await checkTopics(this.deps, change.article, change.before.topicIds);
    return topics.isErr() ? topics : this.takeFiles(change);
  }
}

export class DiscardArticleDraft extends ArticleChange<ArticleCommand, ArticleWithoutChangesError> {
  protected readonly needed = 'AUTHOR';

  protected decide(article: Article, _command: ArticleCommand, ctx: DomainContext): Result<void, ArticleWithoutChangesError> {
    return article.discardDraft(ctx);
  }

  protected override check(change: DecidedChange): Promise<Result<void, never>> {
    return this.keepFiles(change);
  }
}

/** ADR-0170 §1, §9: an editor shows the draft to the customers, and the version is kept for good. */
export class PublishArticle extends ArticleChange<PublishArticleCommand, InvalidArticleError | ArticleArchivedError | ArticleWithoutChangesError> {
  protected readonly needed = 'EDITOR';

  protected decide(article: Article, { changeMatters }: PublishArticleCommand, ctx: DomainContext): Result<void, InvalidArticleError | ArticleArchivedError | ArticleWithoutChangesError> {
    return article.publish(ctx, { changeMatters });
  }

  /** The topic is what orders the suggestions (ADR-0170 §4): an article needs one, unless the product has none to choose. */
  protected override async check({ article, at }: DecidedChange): Promise<Result<void, InvalidArticleError>> {
    if (article.topicIds.length === 0 && (await this.deps.topics.topicsOf(article.productId)).some((topic) => !topic.archived)) return Err(new InvalidArticleError('topicIds', 'REQUIRED'));
    return takeFiles(this.deps, article, NO_FILES, at);
  }

  protected override saved(change: DecidedChange): Promise<void> {
    return this.keepVersion(change);
  }
}

export class ArchiveArticle extends ArticleChange<ArticleCommand, ArticleArchivedError> {
  protected readonly needed = 'EDITOR';

  protected decide(article: Article, _command: ArticleCommand, ctx: DomainContext): Result<void, ArticleArchivedError> {
    return article.archive(ctx);
  }
}

export class RestoreArticle extends ArticleChange<ArticleCommand, ArticleNotArchivedError> {
  protected readonly needed = 'EDITOR';

  protected decide(article: Article, _command: ArticleCommand, ctx: DomainContext): Result<void, ArticleNotArchivedError> {
    return article.restore(ctx);
  }
}
