import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { ArticleNotAllowedError, ArticleNotFoundError } from '../domain/article.errors.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import type { Article } from '../domain/article.js';
import type { KnowledgeAccess, KnowledgeAccessPolicy } from './knowledge-access.policy.js';

export type ArticleAccessError = ArticleNotFoundError | ArticleNotAllowedError;

/**
 * The article, for an actor who may do `needed` with it (ADR-0170 §2, §9). Whoever may not see it is told it does not exist: anybody without a role in the product, and whoever only reads
 * while it is not published. Whoever sees it and may not do this is refused.
 */
export async function loadArticle(
  deps: { readonly articles: ArticleRepository; readonly policy: KnowledgeAccessPolicy },
  actor: ActorRef,
  articleId: string,
  needed: KnowledgeAccess,
): Promise<Result<Article, ArticleAccessError>> {
  const found = await deps.articles.findById(articleId);
  if (found.isNone()) return Err(new ArticleNotFoundError());
  const article = found.unwrap();
  if (!deps.policy.allows(actor, article.productId, article.isPublished ? 'READER' : 'AUTHOR')) return Err(new ArticleNotFoundError());
  return deps.policy.allows(actor, article.productId, needed) ? Ok(article) : Err(new ArticleNotAllowedError());
}
