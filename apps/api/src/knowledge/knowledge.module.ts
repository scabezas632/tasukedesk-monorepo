import { Inject, Injectable, Module } from '@nestjs/common';
import type { FactoryProvider, OnModuleInit, Type } from '@nestjs/common';
import type { Model } from 'mongoose';
import { ContactsModule } from '../contacts/contacts.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { productEraserRegistration, ProductErasureModule } from '../products/product-erasure.module.js';
import { ProductsModule } from '../products/products.module.js';
import type { EventRecorder } from '../shared/application/event-recorder.js';
import type { Scheduler } from '../shared/application/scheduler.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import { EVENT_HANDLER_REGISTRY, EVENT_RECORDER } from '../shared/infrastructure/messaging/messaging.tokens.js';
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
import type { IdGenerator } from '../shared/kernel/id-generator.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY, ID_GENERATOR } from '../shared/shared.tokens.js';
import { AnnounceArticleEditing, LeaveArticleEditing } from './application/article-editing.js';
import { ReadArticleImage, UploadArticleImage } from './application/article-images.js';
import { CountShownArticles, GetArticleIndicators } from './application/article-indicators.js';
import { ListArticleLinks } from './application/article-links.js';
import { GetArticle, GetArticleVersion, ListArticles, ListArticleVersions, ListKnowledgeTopics } from './application/article-reading.js';
import type { ArticleReadingDeps } from './application/article-reading.js';
import { EraseReader, LinkReadingsToTicket, ListReaderData, ListTicketReadings, RecordArticleReading } from './application/article-readings.js';
import { ChangeArticleReview, ListKnowledgeAuthors, RenewArticle } from './application/article-review.js';
import { ArchiveArticle, CreateArticle, DiscardArticleDraft, PublishArticle, RestoreArticle, SaveArticleDraft } from './application/article-writing.js';
import type { ArticleWritingDeps } from './application/article-writing.js';
import { ArticleTermIndex } from './application/article-term-index.js';
import { GetAcademy, GetAcademySection, SearchArticles } from './application/customer-academy.js';
import type { AcademyDeps } from './application/customer-academy.js';
import { GetCustomerArticle, ReadCustomerArticleImage, SuggestArticles } from './application/customer-articles.js';
import { KnowledgeAccessPolicy } from './application/knowledge-access.policy.js';
import { ChangeKnowledgeSettings, GetKnowledgeSettings } from './application/knowledge-settings.js';
import { ListKnowledgeProducts } from './application/list-knowledge-products.js';
import type { ArticleImageNormalizer, ArticleImageStore } from './application/ports/article-images.js';
import type { ArticleEditingStore } from './application/ports/article-editing.store.js';
import type { ArticleReadingStore } from './application/ports/article-reading.store.js';
import type { ArticleSearch } from './application/ports/article-search.js';
import type { ArticleShowingStore } from './application/ports/article-showing.store.js';
import type { KnowledgeAgentNames } from './application/ports/knowledge-agent-names.js';
import type { KnowledgeAuthorDirectory } from './application/ports/knowledge-author.directory.js';
import type { KnowledgeCustomerSource } from './application/ports/knowledge-customer.source.js';
import type { KnowledgeProductDirectory } from './application/ports/knowledge-product.directory.js';
import type { KnowledgeReaderDirectory } from './application/ports/knowledge-reader.directory.js';
import type { KnowledgeTopicDirectory } from './application/ports/knowledge-topic.directory.js';
import { SweepUnusedArticleImages } from './application/sweep-unused-article-images.js';
import type { ArticleImageRepository } from './domain/article-image.repository.js';
import type { ArticleRepository, ArticleVersionRepository } from './domain/article.repository.js';
import type { KnowledgeSettingsRepository } from './domain/knowledge-settings.repository.js';
import { SharpArticleImageNormalizer } from './infrastructure/article-images/sharp-article-image.normalizer.js';
import { ArticleImagesController } from './infrastructure/http/article-images.controller.js';
import { ArticleReadingsController } from './infrastructure/http/article-readings.controller.js';
import { ArticlesController } from './infrastructure/http/articles.controller.js';
import { CustomerAcademyController } from './infrastructure/http/customer-academy.controller.js';
import { CustomerArticlesController } from './infrastructure/http/customer-articles.controller.js';
import { KnowledgeProductsController } from './infrastructure/http/knowledge-products.controller.js';
import { KnowledgeProductEraser } from './infrastructure/knowledge-product-eraser.js';
import { ArticleReadingsHandler } from './infrastructure/messaging/article-readings.handler.js';
import type { ArticleImageDoc } from './infrastructure/persistence/article-image.schema.js';
import type { ArticleReadingDoc } from './infrastructure/persistence/article-reading.schema.js';
import type { ArticleShowingDoc } from './infrastructure/persistence/article-showing.schema.js';
import type { ArticleDoc, ArticleEditorDoc, ArticleVersionDoc } from './infrastructure/persistence/article.schema.js';
import type { KnowledgeSettingsDoc } from './infrastructure/persistence/knowledge-settings.schema.js';
import { KnowledgeTaskRegistration } from './infrastructure/scheduling/sweep-unused-images.task-handler.js';
import { MemoryArticleSearch } from './infrastructure/search/memory-article.search.js';
import { KnowledgeStoreModule } from './knowledge-store.module.js';
import {
  ARTICLE_EDITING_STORE,
  ARTICLE_EDITOR_MODEL,
  ARTICLE_IMAGE_MODEL,
  ARTICLE_IMAGE_NORMALIZER,
  ARTICLE_IMAGE_REPOSITORY,
  ARTICLE_IMAGE_STORE,
  ARTICLE_MODEL,
  ARTICLE_READING_MODEL,
  ARTICLE_READING_STORE,
  ARTICLE_REPOSITORY,
  ARTICLE_SEARCH,
  ARTICLE_SHOWING_MODEL,
  ARTICLE_SHOWING_STORE,
  ARTICLE_VERSION_MODEL,
  ARTICLE_VERSION_REPOSITORY,
  KNOWLEDGE_AGENT_NAMES,
  KNOWLEDGE_AUTHOR_DIRECTORY,
  KNOWLEDGE_CUSTOMER_SOURCE,
  KNOWLEDGE_PRODUCT_DIRECTORY,
  KNOWLEDGE_READER_DIRECTORY,
  KNOWLEDGE_SETTINGS_MODEL,
  KNOWLEDGE_SETTINGS_REPOSITORY,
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

const browsing = <T>(useCase: Type<T> & (new (deps: AcademyDeps) => T)): FactoryProvider<T> => ({
  provide: useCase,
  useFactory: (articles: ArticleRepository, settings: KnowledgeSettingsRepository, customers: KnowledgeCustomerSource, topics: KnowledgeTopicDirectory) => new useCase({ articles, settings, customers, topics }),
  inject: [ARTICLE_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY, KNOWLEDGE_CUSTOMER_SOURCE, KNOWLEDGE_TOPIC_DIRECTORY],
});

/** The academy listens to one event of the tickets, published by `ticketing`: that a customer opened one (ADR-0170 §4, §11). */
@Injectable()
class KnowledgeHandlerRegistration implements OnModuleInit {
  constructor(
    @Inject(EVENT_HANDLER_REGISTRY) private readonly registry: EventHandlerRegistry,
    @Inject(LinkReadingsToTicket) private readonly link: LinkReadingsToTicket,
  ) {}

  onModuleInit(): void {
    this.registry.register(new ArticleReadingsHandler(this.link));
  }
}

/**
 * The knowledge context (ADR-0170 §11): the academy the panel calls «Dojo». Nest wiring only. It and `ticketing` never import each other (a lint rule checks it): what one needs of
 * the other goes through a published event or the panel. What it asks of a product and of an agent comes through ports those contexts implement.
 */
@Module({
  imports: [MongoModule, SharedModule, ProductsModule, IdentityModule, ContactsModule, ProductErasureModule, SchedulingModule, EventingModule, KnowledgeStoreModule],
  controllers: [KnowledgeProductsController, ArticlesController, ArticleImagesController, ArticleReadingsController, CustomerArticlesController, CustomerAcademyController],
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
    {
      provide: GetKnowledgeSettings,
      useFactory: (settings: KnowledgeSettingsRepository, policy: KnowledgeAccessPolicy) => new GetKnowledgeSettings({ settings, policy }),
      inject: [KNOWLEDGE_SETTINGS_REPOSITORY, KnowledgeAccessPolicy],
    },
    {
      provide: ChangeKnowledgeSettings,
      useFactory: (settings: KnowledgeSettingsRepository, products: KnowledgeProductDirectory, policy: KnowledgeAccessPolicy, contexts: DomainContextFactory) => new ChangeKnowledgeSettings({ settings, products, policy, contexts }),
      inject: [KNOWLEDGE_SETTINGS_REPOSITORY, KNOWLEDGE_PRODUCT_DIRECTORY, KnowledgeAccessPolicy, DOMAIN_CONTEXT_FACTORY],
    },
    // ADR-0170 §4: what a customer gets of the academy. The words of the articles stay in this process, so what they write is never searched for in the database.
    { provide: ArticleTermIndex, useFactory: (articles: ArticleRepository) => new ArticleTermIndex(articles), inject: [ARTICLE_REPOSITORY] },
    {
      provide: SuggestArticles,
      useFactory: (articles: ArticleRepository, settings: KnowledgeSettingsRepository, customers: KnowledgeCustomerSource, topics: KnowledgeTopicDirectory, terms: ArticleTermIndex, clock: Clock) =>
        new SuggestArticles({ articles, settings, customers, topics, terms, clock }),
      inject: [ARTICLE_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY, KNOWLEDGE_CUSTOMER_SOURCE, KNOWLEDGE_TOPIC_DIRECTORY, ArticleTermIndex, CLOCK],
    },
    ...[GetAcademy, GetAcademySection].map((useCase) => browsing<unknown>(useCase)),
    { provide: ARTICLE_SEARCH, useFactory: (articles: ArticleRepository, terms: ArticleTermIndex): ArticleSearch => new MemoryArticleSearch(articles, terms), inject: [ARTICLE_REPOSITORY, ArticleTermIndex] },
    {
      provide: SearchArticles,
      useFactory: (customers: KnowledgeCustomerSource, search: ArticleSearch, clock: Clock) => new SearchArticles({ customers, search, clock }),
      inject: [KNOWLEDGE_CUSTOMER_SOURCE, ARTICLE_SEARCH, CLOCK],
    },
    {
      provide: ListArticleLinks,
      useFactory: (articles: ArticleRepository, settings: KnowledgeSettingsRepository, products: KnowledgeProductDirectory, topics: KnowledgeTopicDirectory, search: ArticleSearch, policy: KnowledgeAccessPolicy, clock: Clock) =>
        new ListArticleLinks({ articles, settings, products, topics, search, policy, clock }),
      inject: [ARTICLE_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY, KNOWLEDGE_PRODUCT_DIRECTORY, KNOWLEDGE_TOPIC_DIRECTORY, ARTICLE_SEARCH, KnowledgeAccessPolicy, CLOCK],
    },
    {
      provide: GetCustomerArticle,
      useFactory: (articles: ArticleRepository, customers: KnowledgeCustomerSource) => new GetCustomerArticle({ articles, customers }),
      inject: [ARTICLE_REPOSITORY, KNOWLEDGE_CUSTOMER_SOURCE],
    },
    {
      provide: ReadCustomerArticleImage,
      useFactory: (articles: ArticleRepository, customers: KnowledgeCustomerSource, images: ReadArticleImage) => new ReadCustomerArticleImage({ articles, customers, images }),
      inject: [ARTICLE_REPOSITORY, KNOWLEDGE_CUSTOMER_SOURCE, ReadArticleImage],
    },
    // ADR-0170 §4, §10: what a customer read, for the agent who answers them, and its erasure.
    {
      provide: RecordArticleReading,
      useFactory: (articles: ArticleRepository, customers: KnowledgeCustomerSource, readers: KnowledgeReaderDirectory, readings: ArticleReadingStore, clock: Clock, ids: IdGenerator) =>
        new RecordArticleReading({ articles, customers, readers, readings, clock, ids }),
      inject: [ARTICLE_REPOSITORY, KNOWLEDGE_CUSTOMER_SOURCE, KNOWLEDGE_READER_DIRECTORY, ARTICLE_READING_STORE, CLOCK, ID_GENERATOR],
    },
    { provide: LinkReadingsToTicket, useFactory: (readings: ArticleReadingStore) => new LinkReadingsToTicket(readings), inject: [ARTICLE_READING_STORE] },
    {
      provide: ListTicketReadings,
      useFactory: (readings: ArticleReadingStore, articles: ArticleRepository, versions: ArticleVersionRepository) => new ListTicketReadings({ readings, articles, versions }),
      inject: [ARTICLE_READING_STORE, ARTICLE_REPOSITORY, ARTICLE_VERSION_REPOSITORY],
    },
    { provide: ListReaderData, useFactory: (readings: ArticleReadingStore, policy: KnowledgeAccessPolicy) => new ListReaderData({ readings, policy }), inject: [ARTICLE_READING_STORE, KnowledgeAccessPolicy] },
    {
      provide: EraseReader,
      useFactory: (readings: ArticleReadingStore, products: KnowledgeProductDirectory, policy: KnowledgeAccessPolicy, events: EventRecorder, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
        new EraseReader({ readings, products, policy, events, unitOfWork, contexts }),
      inject: [ARTICLE_READING_STORE, KNOWLEDGE_PRODUCT_DIRECTORY, KnowledgeAccessPolicy, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    // ADR-0170 §4: the indicators, for who publishes.
    {
      provide: CountShownArticles,
      useFactory: (articles: ArticleRepository, settings: KnowledgeSettingsRepository, customers: KnowledgeCustomerSource, showings: ArticleShowingStore, clock: Clock, ids: IdGenerator) =>
        new CountShownArticles({ articles, settings, customers, showings, clock, ids }),
      inject: [ARTICLE_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY, KNOWLEDGE_CUSTOMER_SOURCE, ARTICLE_SHOWING_STORE, CLOCK, ID_GENERATOR],
    },
    {
      provide: GetArticleIndicators,
      useFactory: (articles: ArticleRepository, settings: KnowledgeSettingsRepository, readings: ArticleReadingStore, showings: ArticleShowingStore, policy: KnowledgeAccessPolicy) =>
        new GetArticleIndicators({ articles, settings, readings, showings, policy }),
      inject: [ARTICLE_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY, ARTICLE_READING_STORE, ARTICLE_SHOWING_STORE, KnowledgeAccessPolicy],
    },
    KnowledgeHandlerRegistration,
    KnowledgeTaskRegistration,
    // ADR-0115 §3: what the academy keeps of a product that is deleted.
    productEraserRegistration(
      'knowledge',
      (articles: Model<ArticleDoc>, versions: Model<ArticleVersionDoc>, editors: Model<ArticleEditorDoc>, images: Model<ArticleImageDoc>, settings: Model<KnowledgeSettingsDoc>, readings: Model<ArticleReadingDoc>, showings: Model<ArticleShowingDoc>, store: ArticleImageStore, tenants: TenantContext) =>
        new KnowledgeProductEraser({
          articles: new TenantScopedCollection(articles, tenants),
          versions: new TenantScopedCollection(versions, tenants),
          editors: new TenantScopedCollection(editors, tenants),
          images: new TenantScopedCollection(images, tenants),
          settings: new TenantScopedCollection(settings, tenants),
          readings: new TenantScopedCollection(readings, tenants),
          showings: new TenantScopedCollection(showings, tenants),
          store,
          logger: new NestAppLogger(KnowledgeProductEraser.name),
        }),
      [ARTICLE_MODEL, ARTICLE_VERSION_MODEL, ARTICLE_EDITOR_MODEL, ARTICLE_IMAGE_MODEL, KNOWLEDGE_SETTINGS_MODEL, ARTICLE_READING_MODEL, ARTICLE_SHOWING_MODEL, ARTICLE_IMAGE_STORE, TENANT_CONTEXT],
    ),
  ],
})
export class KnowledgeModule {}
