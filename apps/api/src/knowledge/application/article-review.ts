import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { Article, ArticleReview } from '../domain/article.js';
import { ArticleNotAllowedError, InvalidArticleError } from '../domain/article.errors.js';
import type { ArticleArchivedError, ArticleNotPublishedError } from '../domain/article.errors.js';
import { ArticleChange } from './article-writing.js';
import type { ArticleCommand, DecidedChange } from './article-writing.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import type { KnowledgeAuthor, KnowledgeAuthorDirectory } from './ports/knowledge-author.directory.js';

/** ADR-0170 §3, «Sigue vigente»: the person in charge, or an editor, says what the customers read is still true. Nothing is published. */
export class RenewArticle extends ArticleChange<ArticleCommand, ArticleNotAllowedError | ArticleNotPublishedError> {
  protected readonly needed = 'AUTHOR';

  protected decide(article: Article, { actor }: ArticleCommand, ctx: DomainContext): Result<void, ArticleNotAllowedError | ArticleNotPublishedError> {
    const inCharge = actor.type === 'AGENT' && actor.agentId === article.ownerId;
    return inCharge || this.deps.policy.allows(actor, article.productId, 'EDITOR') ? article.renew(ctx) : Err(new ArticleNotAllowedError());
  }
}

export type ChangeArticleReviewCommand = ArticleCommand & ArticleReview;

/** ADR-0170 §3: an editor names the person in charge, who has to write in the product, and the day of the review. */
export class ChangeArticleReview extends ArticleChange<ChangeArticleReviewCommand, InvalidArticleError | ArticleArchivedError> {
  protected readonly needed = 'EDITOR';

  protected decide(article: Article, { ownerId, reviewOn }: ChangeArticleReviewCommand, ctx: DomainContext): Result<void, InvalidArticleError | ArticleArchivedError> {
    return article.changeReview({ ownerId, reviewOn }, ctx);
  }

  protected override async check({ article }: DecidedChange): Promise<Result<void, InvalidArticleError>> {
    const authors = await this.deps.authors.authorsOf(article.productId);
    return authors.some((author) => author.agentId === article.ownerId) ? Ok(undefined) : Err(new InvalidArticleError('ownerId', 'INVALID'));
  }
}

/** The people an editor may put in charge of an article of the product, by name. */
export class ListKnowledgeAuthors {
  constructor(private readonly deps: { readonly authors: KnowledgeAuthorDirectory; readonly policy: KnowledgeAccessPolicy }) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<readonly KnowledgeAuthor[], ArticleNotAllowedError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    if (!this.deps.policy.allows(query.actor, productId, 'EDITOR')) return Err(new ArticleNotAllowedError());
    return Ok(await this.deps.authors.authorsOf(productId));
  }
}
