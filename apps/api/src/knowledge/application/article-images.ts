import type { AppLogger } from '../../shared/application/app-logger.js';
import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { newArticleFile } from '../domain/article-file.js';
import { ArticleImageNotFoundError } from '../domain/article-image.errors.js';
import type { ArticleImage } from '../domain/article-image.js';
import type { ArticleImageRepository } from '../domain/article-image.repository.js';
import { ArticleNotAllowedError, InvalidArticleError } from '../domain/article.errors.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import type { ArticleImageContent, ArticleImageNormalizer, ArticleImageStore, ArticleImageUploadRefusal } from './ports/article-images.js';
import type { KnowledgeProductDirectory } from './ports/knowledge-product.directory.js';
import { sweepUnusedFilesTaskOf } from './sweep-unused-article-files.js';

export interface UploadArticleImageDeps {
  readonly images: ArticleImageRepository;
  readonly store: ArticleImageStore;
  readonly normalizer: ArticleImageNormalizer;
  readonly scheduler: Scheduler;
  readonly products: KnowledgeProductDirectory;
  readonly policy: KnowledgeAccessPolicy;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

export interface UploadArticleImageCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  /** What was sent, already cut at the limit; empty when nothing was. */
  readonly bytes: Uint8Array;
}

/**
 * ADR-0170 §1: an image of a product, by whoever writes in it. It belongs to the product and not to an article, so a draft that was never saved can already show it. The row is written
 * before the bytes: whatever stops in between leaves a row nobody names, which the sweep deletes with its bytes, and never bytes nobody knows of.
 */
export class UploadArticleImage {
  constructor(private readonly deps: UploadArticleImageDeps) {}

  async execute(command: UploadArticleImageCommand): Promise<Result<Pick<ArticleImage, 'id' | 'width' | 'height'>, ArticleNotAllowedError | InvalidArticleError | ArticleImageUploadRefusal>> {
    const { images, store, normalizer, scheduler, products, policy, unitOfWork, contexts } = this.deps;
    const productId = canonicalUuid(command.productId) ?? command.productId;
    if (!policy.allows(command.actor, productId, 'AUTHOR')) return Err(new ArticleNotAllowedError());
    if ((await products.findMany([productId])).length === 0) return Err(new InvalidArticleError('productId', 'INVALID'));
    const normalized = await normalizer.normalize(command.bytes);
    if (normalized.isErr()) return normalized;
    const { bytes, width, height } = normalized.unwrap();
    const ctx = contexts.create({ actor: command.actor });
    const image: ArticleImage = { ...newArticleFile(productId, ctx), width, height, size: bytes.length };
    await unitOfWork.run(async () => {
      await images.add(image);
      await scheduler.schedule(sweepUnusedFilesTaskOf('image', ctx.now));
      return Ok(undefined);
    });
    try {
      await store.put(ctx.tenantId, image.id, bytes);
    } catch (error) {
      await images.markRemoved(image, ctx.now).catch(() => false); // best effort: unmarked, the sweep finds it unused later
      throw error;
    }
    return Ok({ id: image.id, width, height });
  }
}

export interface ReadArticleImageDeps {
  readonly articles: Pick<ArticleRepository, 'publishesFile'>;
  readonly images: Pick<ArticleImageRepository, 'find'>;
  readonly store: Pick<ArticleImageStore, 'open'>;
  readonly policy: KnowledgeAccessPolicy;
  readonly logger: AppLogger;
}

/**
 * ADR-0170 §2, §9: who sees an image. Whoever writes in the product, any image of it; whoever only reads, one that an article shows its readers now. Every other case is one and the same
 * answer, that there is no such image, so nobody learns through it that somebody is writing.
 */
export class ReadArticleImage {
  constructor(private readonly deps: ReadArticleImageDeps) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string; readonly imageId: string }): Promise<Result<ArticleImageContent, ArticleImageNotFoundError>> {
    const { actor, imageId } = query;
    const productId = canonicalUuid(query.productId) ?? query.productId;
    if (this.deps.policy.allows(actor, productId, 'AUTHOR')) return this.open(actor.tenantId, productId, imageId);
    if (this.deps.policy.allows(actor, productId, 'READER')) return this.published(actor.tenantId, productId, imageId);
    return Err(new ArticleImageNotFoundError());
  }

  /** The image, if an article of the product that is published now shows it. It asks nothing about who reads: the caller has checked that they read what the product publishes. */
  async published(tenantId: TenantId, productId: string, imageId: string): Promise<Result<ArticleImageContent, ArticleImageNotFoundError>> {
    return (await this.deps.articles.publishesFile(productId, 'image', imageId)) ? this.open(tenantId, productId, imageId) : Err(new ArticleImageNotFoundError());
  }

  /** Any image of the product. It asks nothing about who reads either: the caller has checked that they read what shows it. */
  async open(tenantId: TenantId, productId: string, imageId: string): Promise<Result<ArticleImageContent, ArticleImageNotFoundError>> {
    const image = await this.deps.images.find(productId, imageId);
    if (image.isNone()) return Err(new ArticleImageNotFoundError());
    const { id } = image.unwrap();
    const content = await this.deps.store.open(tenantId, id);
    if (content.isSome()) return Ok(content.unwrap());
    this.deps.logger.warn('article_image_content_missing', { imageId: id });
    return Err(new ArticleImageNotFoundError());
  }
}
