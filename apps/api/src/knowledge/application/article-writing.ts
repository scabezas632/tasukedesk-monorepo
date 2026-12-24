import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ArticleLimitReachedError, ArticleNotAllowedError, InvalidArticleError } from '../domain/article.errors.js';
import type { ArticleArchivedError, ArticleNotArchivedError, ArticleWithoutChangesError } from '../domain/article.errors.js';
import type { ArticleRepository, ArticleVersionRepository } from '../domain/article.repository.js';
import { Article, MAX_ARTICLES } from '../domain/article.js';
import type { ArticleContent } from '../domain/article.js';
import type { KnowledgeAccess, KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import { loadArticle } from './load-article.js';
import type { ArticleAccessError } from './load-article.js';
import type { KnowledgeProductDirectory } from './ports/knowledge-product.directory.js';
import type { KnowledgeTopicDirectory } from './ports/knowledge-topic.directory.js';

export interface ArticleWritingDeps {
  readonly articles: ArticleRepository;
  readonly versions: ArticleVersionRepository;
  readonly topics: KnowledgeTopicDirectory;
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
  readonly content: ArticleContent;
  readonly correlationId?: string | undefined;
}

export interface ArticleCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly articleId: string;
  /** The version the caller read. The article changed since: 409, and what they wrote is not saved over what somebody else did (ADR-0170 §1). */
  readonly expectedVersion: number;
  readonly correlationId?: string | undefined;
}

export interface SaveArticleDraftCommand extends ArticleCommand {
  readonly content: ArticleContent;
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

/** ADR-0170 §1, §9: a new draft of a product, by whoever writes in it. */
export class CreateArticle {
  constructor(private readonly deps: ArticleWritingDeps) {}

  async execute(command: CreateArticleCommand): Promise<Result<ArticleSaved & { readonly articleId: string }, CreateArticleError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    if (!this.deps.policy.allows(command.actor, productId, 'AUTHOR')) return Err(new ArticleNotAllowedError());
    const created = Article.create({ productId, content: command.content }, this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId }));
    if (created.isErr()) return created;
    const article = created.unwrap();
    return this.deps.unitOfWork.run(async (): Promise<Result<ArticleSaved & { readonly articleId: string }, CreateArticleError>> => {
      if ((await this.deps.products.findMany([productId])).length === 0) return Err(new InvalidArticleError('productId', 'INVALID'));
      if ((await this.deps.articles.countByProduct(productId)) >= MAX_ARTICLES) return Err(new ArticleLimitReachedError(MAX_ARTICLES));
      const checked = await checkTopics(this.deps, article, []);
      if (checked.isErr()) return checked;
      const saved = await this.deps.articles.save(article);
      return saved.isErr() ? saved : Ok({ articleId: article.id, version: article.version + 1 });
    });
  }
}

/**
 * The one shape of every change to an article: load it for whoever may make the change, refuse it when it is no longer the one the caller read, let the aggregate decide, check what needs a
 * read, and save it with its events. A change that records nothing saves nothing.
 */
abstract class ArticleChange<C extends ArticleCommand, E> {
  constructor(protected readonly deps: ArticleWritingDeps) {}

  protected abstract readonly needed: KnowledgeAccess;
  protected abstract decide(article: Article, command: C, ctx: DomainContext): Result<void, E>;

  /** What the change needs checked against the other contexts before it is saved; `before` are the topics the article had. */
  protected check?(article: Article, before: readonly string[]): Promise<Result<void, E>>;

  /** What else the change writes in the same unit of work, once the article is saved. */
  protected saved?(article: Article): Promise<void>;

  execute(command: C): Promise<Result<ArticleSaved, E | ArticleChangeError>> {
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.deps.unitOfWork.run(async (): Promise<Result<ArticleSaved, E | ArticleChangeError>> => {
      const loaded = await loadArticle(this.deps, command.actor, command.articleId, this.needed);
      if (loaded.isErr()) return loaded;
      const article = loaded.unwrap();
      if (article.version !== command.expectedVersion) return Err(new ConcurrencyError('Article', article.id));
      const before = article.topicIds;
      const decided = this.decide(article, command, ctx);
      if (decided.isErr()) return decided;
      if (article.peekEvents().length === 0) return Ok({ version: article.version });
      const checked = await this.check?.(article, before);
      if (checked?.isErr()) return checked;
      const written = await this.deps.articles.save(article);
      if (written.isErr()) return written;
      await this.saved?.(article);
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

  protected override check(article: Article, before: readonly string[]): Promise<Result<void, InvalidArticleError>> {
    return checkTopics(this.deps, article, before);
  }
}

export class DiscardArticleDraft extends ArticleChange<ArticleCommand, ArticleWithoutChangesError> {
  protected readonly needed = 'AUTHOR';

  protected decide(article: Article, _command: ArticleCommand, ctx: DomainContext): Result<void, ArticleWithoutChangesError> {
    return article.discardDraft(ctx);
  }
}

/** ADR-0170 §1, §9: an editor shows the draft to the customers, and the version is kept for good. */
export class PublishArticle extends ArticleChange<ArticleCommand, InvalidArticleError | ArticleArchivedError | ArticleWithoutChangesError> {
  protected readonly needed = 'EDITOR';

  protected decide(article: Article, _command: ArticleCommand, ctx: DomainContext): Result<void, InvalidArticleError | ArticleArchivedError | ArticleWithoutChangesError> {
    return article.publish(ctx);
  }

  /** The topic is what orders the suggestions (ADR-0170 §4): an article needs one, unless the product has none to choose. */
  protected override async check(article: Article): Promise<Result<void, InvalidArticleError>> {
    if (article.topicIds.length > 0) return Ok(undefined);
    const topics = await this.deps.topics.topicsOf(article.productId);
    return topics.some((topic) => !topic.archived) ? Err(new InvalidArticleError('topicIds', 'REQUIRED')) : Ok(undefined);
  }

  protected override async saved(article: Article): Promise<void> {
    const published = article.published;
    if (published !== null) await this.deps.versions.add({ articleId: article.id, productId: article.productId, ...published });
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
