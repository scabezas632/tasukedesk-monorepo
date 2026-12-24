import { Module } from '@nestjs/common';
import type { FactoryProvider, Type } from '@nestjs/common';
import type { Model } from 'mongoose';
import { IdentityModule } from '../identity/identity.module.js';
import { productEraserRegistration, ProductErasureModule } from '../products/product-erasure.module.js';
import { ProductsModule } from '../products/products.module.js';
import type { Scheduler } from '../shared/application/scheduler.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { SchedulingModule } from '../shared/infrastructure/scheduling/scheduling.module.js';
import { SCHEDULER } from '../shared/infrastructure/scheduling/scheduling.tokens.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { AnnounceArticleEditing, LeaveArticleEditing } from './application/article-editing.js';
import { ReadArticleImage, UploadArticleImage } from './application/article-images.js';
import { GetArticle, GetArticleVersion, ListArticles, ListArticleVersions, ListKnowledgeTopics } from './application/article-reading.js';
import type { ArticleReadingDeps } from './application/article-reading.js';
import { ChangeArticleReview, ListKnowledgeAuthors, RenewArticle } from './application/article-review.js';
import { ArchiveArticle, CreateArticle, DiscardArticleDraft, PublishArticle, RestoreArticle, SaveArticleDraft } from './application/article-writing.js';
import type { ArticleWritingDeps } from './application/article-writing.js';
import { KnowledgeAccessPolicy } from './application/knowledge-access.policy.js';
import { ListKnowledgeProducts } from './application/list-knowledge-products.js';
import type { ArticleImageNormalizer, ArticleImageStore } from './application/ports/article-images.js';
import type { ArticleEditingStore } from './application/ports/article-editing.store.js';
import type { KnowledgeAgentNames } from './application/ports/knowledge-agent-names.js';
import type { KnowledgeAuthorDirectory } from './application/ports/knowledge-author.directory.js';
import type { KnowledgeProductDirectory } from './application/ports/knowledge-product.directory.js';
import type { KnowledgeTopicDirectory } from './application/ports/knowledge-topic.directory.js';
import { SweepUnusedArticleImages } from './application/sweep-unused-article-images.js';
import type { ArticleImageRepository } from './domain/article-image.repository.js';
import type { ArticleRepository, ArticleVersionRepository } from './domain/article.repository.js';
import { SharpArticleImageNormalizer } from './infrastructure/article-images/sharp-article-image.normalizer.js';
import { ArticleImagesController } from './infrastructure/http/article-images.controller.js';
import { ArticlesController } from './infrastructure/http/articles.controller.js';
import { KnowledgeProductsController } from './infrastructure/http/knowledge-products.controller.js';
import { KnowledgeProductEraser } from './infrastructure/knowledge-product-eraser.js';
import type { ArticleImageDoc } from './infrastructure/persistence/article-image.schema.js';
import type { ArticleDoc, ArticleEditorDoc, ArticleVersionDoc } from './infrastructure/persistence/article.schema.js';
import { KnowledgeTaskRegistration } from './infrastructure/scheduling/sweep-unused-images.task-handler.js';
import { KnowledgeStoreModule } from './knowledge-store.module.js';
import {
  ARTICLE_EDITING_STORE,
  ARTICLE_EDITOR_MODEL,
  ARTICLE_IMAGE_MODEL,
  ARTICLE_IMAGE_NORMALIZER,
  ARTICLE_IMAGE_REPOSITORY,
  ARTICLE_IMAGE_STORE,
  ARTICLE_MODEL,
  ARTICLE_REPOSITORY,
  ARTICLE_VERSION_MODEL,
  ARTICLE_VERSION_REPOSITORY,
  KNOWLEDGE_AGENT_NAMES,
  KNOWLEDGE_AUTHOR_DIRECTORY,
  KNOWLEDGE_PRODUCT_DIRECTORY,
  KNOWLEDGE_TOPIC_DIRECTORY,
} from './knowledge.tokens.js';

const writing = <T>(useCase: Type<T> & (new (deps: ArticleWritingDeps) => T)): FactoryProvider<T> => ({
  provide: useCase,
  useFactory: (
    articles: ArticleRepository,
    versions: ArticleVersionRepository,
    images: ArticleImageRepository,
    topics: KnowledgeTopicDirectory,
    authors: KnowledgeAuthorDirectory,
    products: KnowledgeProductDirectory,
    policy: KnowledgeAccessPolicy,
    unitOfWork: UnitOfWork,
    contexts: DomainContextFactory,
  ) => new useCase({ articles, versions, images, topics, authors, products, policy, unitOfWork, contexts }),
  inject: [ARTICLE_REPOSITORY, ARTICLE_VERSION_REPOSITORY, ARTICLE_IMAGE_REPOSITORY, KNOWLEDGE_TOPIC_DIRECTORY, KNOWLEDGE_AUTHOR_DIRECTORY, KNOWLEDGE_PRODUCT_DIRECTORY, KnowledgeAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
});

const reading = <T>(useCase: Type<T> & (new (deps: ArticleReadingDeps) => T)): FactoryProvider<T> => ({
  provide: useCase,
  useFactory: (
    articles: ArticleRepository,
    versions: ArticleVersionRepository,
    topics: KnowledgeTopicDirectory,
    names: KnowledgeAgentNames,
    authors: KnowledgeAuthorDirectory,
    clock: Clock,
    policy: KnowledgeAccessPolicy,
  ) => new useCase({ articles, versions, topics, names, authors, clock, policy }),
  inject: [ARTICLE_REPOSITORY, ARTICLE_VERSION_REPOSITORY, KNOWLEDGE_TOPIC_DIRECTORY, KNOWLEDGE_AGENT_NAMES, KNOWLEDGE_AUTHOR_DIRECTORY, CLOCK, KnowledgeAccessPolicy],
});

/**
 * The knowledge context (ADR-0170 §11): the academy the panel calls «Dojo». Nest wiring only. It and `ticketing` never import each other (a lint rule checks it): what one needs of
 * the other goes through a published event or the panel. What it asks of a product and of an agent comes through ports those contexts implement.
 */
@Module({
  imports: [MongoModule, SharedModule, ProductsModule, IdentityModule, ProductErasureModule, SchedulingModule, KnowledgeStoreModule],
  controllers: [KnowledgeProductsController, ArticlesController, ArticleImagesController],
  providers: [
    { provide: KnowledgeAccessPolicy, useFactory: () => new KnowledgeAccessPolicy() },
    {
      provide: ListKnowledgeProducts,
      useFactory: (products: KnowledgeProductDirectory, policy: KnowledgeAccessPolicy) => new ListKnowledgeProducts(products, policy),
      inject: [KNOWLEDGE_PRODUCT_DIRECTORY, KnowledgeAccessPolicy],
    },
    ...[CreateArticle, SaveArticleDraft, DiscardArticleDraft, PublishArticle, ArchiveArticle, RestoreArticle, RenewArticle, ChangeArticleReview].map((useCase) => writing<unknown>(useCase)),
    ...[ListArticles, GetArticle, ListArticleVersions, GetArticleVersion, ListKnowledgeTopics, ListKnowledgeAuthors].map((useCase) => reading<unknown>(useCase)),
    {
      provide: AnnounceArticleEditing,
      useFactory: (articles: ArticleRepository, editing: ArticleEditingStore, names: KnowledgeAgentNames, policy: KnowledgeAccessPolicy, clock: Clock) => new AnnounceArticleEditing({ articles, editing, names, policy, clock }),
      inject: [ARTICLE_REPOSITORY, ARTICLE_EDITING_STORE, KNOWLEDGE_AGENT_NAMES, KnowledgeAccessPolicy, CLOCK],
    },
    {
      provide: LeaveArticleEditing,
      useFactory: (articles: ArticleRepository, editing: ArticleEditingStore, policy: KnowledgeAccessPolicy) => new LeaveArticleEditing({ articles, editing, policy }),
      inject: [ARTICLE_REPOSITORY, ARTICLE_EDITING_STORE, KnowledgeAccessPolicy],
    },
    { provide: ARTICLE_IMAGE_NORMALIZER, useFactory: (): ArticleImageNormalizer => new SharpArticleImageNormalizer() },
    {
      provide: UploadArticleImage,
      useFactory: (
        images: ArticleImageRepository,
        store: ArticleImageStore,
        normalizer: ArticleImageNormalizer,
        scheduler: Scheduler,
        products: KnowledgeProductDirectory,
        policy: KnowledgeAccessPolicy,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
      ) => new UploadArticleImage({ images, store, normalizer, scheduler, products, policy, unitOfWork, contexts }),
      inject: [ARTICLE_IMAGE_REPOSITORY, ARTICLE_IMAGE_STORE, ARTICLE_IMAGE_NORMALIZER, SCHEDULER, KNOWLEDGE_PRODUCT_DIRECTORY, KnowledgeAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: ReadArticleImage,
      useFactory: (articles: ArticleRepository, images: ArticleImageRepository, store: ArticleImageStore, policy: KnowledgeAccessPolicy) =>
        new ReadArticleImage({ articles, images, store, policy, logger: new NestAppLogger(ReadArticleImage.name) }),
      inject: [ARTICLE_REPOSITORY, ARTICLE_IMAGE_REPOSITORY, ARTICLE_IMAGE_STORE, KnowledgeAccessPolicy],
    },
    {
      provide: SweepUnusedArticleImages,
      useFactory: (images: ArticleImageRepository, articles: ArticleRepository, versions: ArticleVersionRepository, store: ArticleImageStore, clock: Clock) =>
        new SweepUnusedArticleImages({ images, articles, versions, store, clock, logger: new NestAppLogger(SweepUnusedArticleImages.name) }),
      inject: [ARTICLE_IMAGE_REPOSITORY, ARTICLE_REPOSITORY, ARTICLE_VERSION_REPOSITORY, ARTICLE_IMAGE_STORE, CLOCK],
    },
    KnowledgeTaskRegistration,
    // ADR-0115 §3: what the academy keeps of a product that is deleted.
    productEraserRegistration(
      'knowledge',
      (articles: Model<ArticleDoc>, versions: Model<ArticleVersionDoc>, editors: Model<ArticleEditorDoc>, images: Model<ArticleImageDoc>, store: ArticleImageStore, tenants: TenantContext) =>
        new KnowledgeProductEraser({
          articles: new TenantScopedCollection(articles, tenants),
          versions: new TenantScopedCollection(versions, tenants),
          editors: new TenantScopedCollection(editors, tenants),
          images: new TenantScopedCollection(images, tenants),
          store,
          logger: new NestAppLogger(KnowledgeProductEraser.name),
        }),
      [ARTICLE_MODEL, ARTICLE_VERSION_MODEL, ARTICLE_EDITOR_MODEL, ARTICLE_IMAGE_MODEL, ARTICLE_IMAGE_STORE, TENANT_CONTEXT],
    ),
  ],
})
export class KnowledgeModule {}
