import { Inject, Injectable, Module } from '@nestjs/common';
import type { FactoryProvider, OnModuleInit, Type } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import type { Model } from 'mongoose';
import { academyDomainsOf, academyPublicUrlsConfig } from '../config/academy-public-urls.config.js';
import { customerPublicUrlConfig } from '../config/customer-public-url.config.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { apiPublicUrlConfig } from '../identity/infrastructure/config/api-public-url.config.js';
import { PersonalDataHoldersModule, personalDataHolderRegistration, personDataSourceRegistration } from '../privacy/personal-data-holders.module.js';
import { productEraserRegistration, ProductErasureModule } from '../products/product-erasure.module.js';
import { ProductsModule } from '../products/products.module.js';
import type { EventRecorder } from '../shared/application/event-recorder.js';
import type { RateLimiter } from '../shared/application/rate-limiter.js';
import type { Scheduler } from '../shared/application/scheduler.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { InMemoryRateLimiter } from '../shared/infrastructure/in-memory-rate-limiter.js';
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
import type { Option } from '../shared/kernel/result.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY, ID_GENERATOR } from '../shared/shared.tokens.js';
import { AcademyPages } from './application/academy-pages.js';
import { AnnounceArticleEditing, LeaveArticleEditing } from './application/article-editing.js';
import { ReadArticleImage, UploadArticleImage } from './application/article-images.js';
import { CountShownArticles, GetArticleIndicators } from './application/article-indicators.js';
import { ListArticleLinks } from './application/article-links.js';
import { GetArticle, GetArticleVersion, ListArticles, ListArticleVersions, ListKnowledgeTopics } from './application/article-reading.js';
import type { ArticleReadingDeps } from './application/article-reading.js';
import { EraseReader, LinkReadingsToTicket, ListContactReadings, ListReaderData, ListTicketReadings, RecordArticleReading } from './application/article-readings.js';
import { ChangeArticleReview, ListKnowledgeAuthors, RenewArticle } from './application/article-review.js';
import { ConfirmArticleTranslation, DiscardArticleTranslation, PublishArticleTranslation, SaveArticleTranslation, WithdrawArticleTranslation } from './application/article-translating.js';
import { ArchiveArticle, CreateArticle, DiscardArticleDraft, PublishArticle, RestoreArticle, SaveArticleDraft } from './application/article-writing.js';
import type { ArticleWritingDeps } from './application/article-writing.js';
import { ArticleLengths } from './application/article-lengths.js';
import { ArticleTermIndex } from './application/article-term-index.js';
import { SpokenWordIndex } from './application/spoken-word-index.js';
import { AddArticleCaptions, ReadArticleCaptions } from './application/article-captions.js';
import { AddressArticleVideoUpload, CompleteArticleVideo, StartArticleVideo, WatchArticleVideo } from './application/article-videos.js';
import type { ArticleVideoDeps } from './application/article-videos.js';
import { DiscardCaptionGeneration, GenerateArticleCaptions, ReadCaptionGeneration, WriteGeneratedCaptions } from './application/caption-generation.js';
import { AnnulCertificate } from './application/certificate-annulment.js';
import { GetCompanyPerson, GetCompanySubject, ListCompanyPeople, ListCompanySubjects } from './application/company-progress.js';
import type { CompanyProgressDeps } from './application/company-progress.js';
import { GetAcademy, GetAcademySection, SearchAcademy } from './application/customer-academy.js';
import type { AcademyDeps } from './application/customer-academy.js';
import { GetCustomerArticle, ReadCustomerArticleCaptions, ReadCustomerArticleImage, SuggestArticles, WatchCustomerArticleVideo } from './application/customer-articles.js';
import { CorrectCertificateName, ListCustomerCertificates, OpenCertificate, ShareCertificate } from './application/customer-certificates.js';
import type { CustomerCertificatesDeps } from './application/customer-certificates.js';
import { AnswerExam, GetCustomerExam } from './application/customer-exams.js';
import type { AnswerExamDeps } from './application/customer-exams.js';
import { CompleteArticle, GetCustomerCourse, ReadCustomerCourseImage, SettleCourses } from './application/customer-courses.js';
import { GetExam, ListExamPassers, SaveExam } from './application/exam-editing.js';
import { GetCertificatePage } from './application/get-certificate-page.js';
import { KnowledgeAccessPolicy } from './application/knowledge-access.policy.js';
import { ChangeKnowledgeSettings, GetKnowledgeSettings } from './application/knowledge-settings.js';
import { GetCourse, ListArticleCompleters, ListCourses, ListCourseCompleters } from './application/course-reading.js';
import { ArchiveCourse, ChangeCourse, CreateCourse, PublishCourse, RestoreCourse } from './application/course-writing.js';
import type { CourseWritingDeps } from './application/course-writing.js';
import { GetLearningPath, ListLearningPathCompleters, ListLearningPaths } from './application/learning-path-reading.js';
import { ArchiveLearningPath, ChangeLearningPath, CreateLearningPath, PublishLearningPath, RestoreLearningPath } from './application/learning-path-writing.js';
import type { LearningPathWritingDeps } from './application/learning-path-writing.js';
import type { LearningPathRepository } from './domain/learning-path.repository.js';
import { GetCustomerLearningPath } from './application/customer-learning-paths.js';
import { LearningPathsController } from './infrastructure/http/learning-paths.controller.js';
import type { LearningPathDoc } from './infrastructure/persistence/learning-path.schema.js';
import { ListKnowledgeProducts } from './application/list-knowledge-products.js';
import type { AcademyPortalOwners } from './application/ports/academy-portal-owners.js';
import type { ArticleImageNormalizer, ArticleImageStore } from './application/ports/article-images.js';
import type { ArticleEditingStore } from './application/ports/article-editing.store.js';
import type { ArticleReadingStore } from './application/ports/article-reading.store.js';
import type { ArticleSearch } from './application/ports/article-search.js';
import type { ArticleShowingStore } from './application/ports/article-showing.store.js';
import type { ArticleVideoStore } from './application/ports/article-videos.js';
import type { CaptionGenerator } from './application/ports/caption-generator.js';
import type { CertificateLinks } from './application/ports/certificate-links.js';
import type { CompanyPeopleDirectory } from './application/ports/company-people.directory.js';
import type { ExamAttemptStore } from './application/ports/exam-attempt.store.js';
import type { KnowledgeAgentNames } from './application/ports/knowledge-agent-names.js';
import type { KnowledgeAppearanceDirectory } from './application/ports/knowledge-appearance.directory.js';
import type { KnowledgeAuthorDirectory } from './application/ports/knowledge-author.directory.js';
import type { KnowledgeCalendar } from './application/ports/knowledge-calendar.js';
import type { KnowledgeCustomerSource } from './application/ports/knowledge-customer.source.js';
import type { KnowledgeProductDirectory } from './application/ports/knowledge-product.directory.js';
import type { KnowledgeReaderDirectory } from './application/ports/knowledge-reader.directory.js';
import type { KnowledgeReaderNames } from './application/ports/knowledge-reader-names.js';
import type { KnowledgeTopicDirectory } from './application/ports/knowledge-topic.directory.js';
import type { LearningProgressStore } from './application/ports/learning-progress.store.js';
import { NO_BYTES, SweepUnusedArticleFiles } from './application/sweep-unused-article-files.js';
import type { ArticleFileKind } from './domain/article-file.js';
import type { AcademyPortalRepository } from './domain/academy-portal.repository.js';
import type { ArticleImageRepository } from './domain/article-image.repository.js';
import type { ArticleCaptionsRepository } from './domain/article-captions.repository.js';
import type { ArticleVideoRepository } from './domain/article-video.repository.js';
import type { CaptionGenerationRepository } from './domain/caption-generation.repository.js';
import type { ArticleRepository, ArticleVersionRepository } from './domain/article.repository.js';
import type { CertificateRepository } from './domain/certificate.repository.js';
import type { ExamRepository } from './domain/exam.repository.js';
import type { KnowledgeSettingsRepository } from './domain/knowledge-settings.repository.js';
import type { CourseRepository } from './domain/course.repository.js';
import { SharpArticleImageNormalizer } from './infrastructure/article-images/sharp-article-image.normalizer.js';
import { CryptoCertificateLinks } from './infrastructure/crypto-certificate-links.js';
import { ArticleImagesController } from './infrastructure/http/article-images.controller.js';
import { ArticleReadingsController } from './infrastructure/http/article-readings.controller.js';
import { captionGeneratorConfig, captionGeneratorOf } from './infrastructure/caption-generator/caption-generator.config.js';
import { ArticleVideosController } from './infrastructure/http/article-videos.controller.js';
import { CaptionGenerationController } from './infrastructure/http/caption-generation.controller.js';
import { ArticlesController } from './infrastructure/http/articles.controller.js';
import { CertificatesController } from './infrastructure/http/certificates.controller.js';
import { CustomerAcademyController } from './infrastructure/http/customer-academy.controller.js';
import { CustomerArticlesController } from './infrastructure/http/customer-articles.controller.js';
import { CustomerCertificatesController } from './infrastructure/http/customer-certificates.controller.js';
import { CustomerCompanyProgressController } from './infrastructure/http/customer-company-progress.controller.js';
import { CustomerExamsController } from './infrastructure/http/customer-exams.controller.js';
import { ExamsController } from './infrastructure/http/exams.controller.js';
import { KnowledgeProductsController } from './infrastructure/http/knowledge-products.controller.js';
import { CoursesController } from './infrastructure/http/courses.controller.js';
import { PublicCertificatesController } from './infrastructure/http/public-certificates.controller.js';
import { KnowledgePersonDataSource } from './infrastructure/persistence/knowledge-person-data-source.js';
import { knowledgePersonalDataHolder } from './infrastructure/persistence/knowledge-personal-data-holder.js';
import { KnowledgeProductEraser } from './infrastructure/knowledge-product-eraser.js';
import { ArticleReadingsHandler } from './infrastructure/messaging/article-readings.handler.js';
import { CoursesHandler } from './infrastructure/messaging/courses.handler.js';
import type { AcademyPortalDoc } from './infrastructure/persistence/academy-portal.schema.js';
import type { ArticleImageDoc } from './infrastructure/persistence/article-image.schema.js';
import type { ArticleReadingDoc } from './infrastructure/persistence/article-reading.schema.js';
import type { ArticleShowingDoc } from './infrastructure/persistence/article-showing.schema.js';
import type { ArticleCaptionsDoc } from './infrastructure/persistence/article-captions.schema.js';
import type { ArticleVideoDoc } from './infrastructure/persistence/article-video.schema.js';
import type { ArticleDoc, ArticleEditorDoc, ArticleVersionDoc } from './infrastructure/persistence/article.schema.js';
import type { CertificateDoc } from './infrastructure/persistence/certificate.schema.js';
import type { ExamAttemptDoc } from './infrastructure/persistence/exam-attempt.schema.js';
import type { ExamDoc } from './infrastructure/persistence/exam.schema.js';
import type { KnowledgeSettingsDoc } from './infrastructure/persistence/knowledge-settings.schema.js';
import type { CourseDoc } from './infrastructure/persistence/course.schema.js';
import type { LearningProgressDoc } from './infrastructure/persistence/learning-progress.schema.js';
import { KnowledgeTaskRegistration } from './infrastructure/scheduling/sweep-unused-files.task-handler.js';
import { MemoryArticleSearch } from './infrastructure/search/memory-article.search.js';
import { KnowledgeStoreModule } from './knowledge-store.module.js';
import {
  ACADEMY_PORTAL_MODEL,
  ACADEMY_PORTAL_OWNERS,
  ACADEMY_PORTAL_REPOSITORY,
  ARTICLE_EDITING_STORE,
  ARTICLE_EDITOR_MODEL,
  ARTICLE_FILE_SWEEPS,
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
  ARTICLE_VIDEO_MODEL,
  ARTICLE_CAPTIONS_MODEL,
  ARTICLE_CAPTIONS_REPOSITORY,
  ARTICLE_VIDEO_REPOSITORY,
  ARTICLE_VIDEO_STORE,
  CAPTION_GENERATION_REPOSITORY,
  CAPTION_GENERATOR,
  CERTIFICATE_LINKS,
  CERTIFICATE_MODEL,
  CERTIFICATE_PAGE_RATE_LIMITER,
  CERTIFICATE_REPOSITORY,
  COMPANY_PEOPLE_DIRECTORY,
  EXAM_ATTEMPT_MODEL,
  EXAM_ATTEMPT_STORE,
  EXAM_MODEL,
  EXAM_REPOSITORY,
  KNOWLEDGE_AGENT_NAMES,
  KNOWLEDGE_APPEARANCE_DIRECTORY,
  KNOWLEDGE_AUTHOR_DIRECTORY,
  KNOWLEDGE_CALENDAR,
  KNOWLEDGE_CUSTOMER_SOURCE,
  KNOWLEDGE_PRODUCT_DIRECTORY,
  KNOWLEDGE_PUBLIC_PAGE_APPEARANCE_DIRECTORY,
  KNOWLEDGE_READER_DIRECTORY,
  KNOWLEDGE_READER_NAMES,
  KNOWLEDGE_SETTINGS_MODEL,
  KNOWLEDGE_SETTINGS_REPOSITORY,
  KNOWLEDGE_TOPIC_DIRECTORY,
  COURSE_MODEL,
  COURSE_REPOSITORY,
  LEARNING_PATH_MODEL,
  LEARNING_PATH_REPOSITORY,
  LEARNING_PROGRESS_MODEL,
  LEARNING_PROGRESS_STORE,
} from './knowledge.tokens.js';

/** ADR-0170 §7: for one network address, as the other public pages (an office shares one address). */
const CERTIFICATE_PAGE_RATE_LIMIT = { limit: 120, windowSeconds: 60, maxKeys: 10_000 };

const writing = <T>(useCase: Type<T> & (new (deps: ArticleWritingDeps) => T)): FactoryProvider<T> => ({
  provide: useCase,
  useFactory: (
    articles: ArticleRepository,
    versions: ArticleVersionRepository,
    image: ArticleImageRepository,
    video: ArticleVideoRepository,
    captions: ArticleCaptionsRepository,
    topics: KnowledgeTopicDirectory,
    authors: KnowledgeAuthorDirectory,
    products: KnowledgeProductDirectory,
    policy: KnowledgeAccessPolicy,
    unitOfWork: UnitOfWork,
    contexts: DomainContextFactory,
  ) => new useCase({ articles, versions, files: { image, video, captions }, topics, authors, products, policy, unitOfWork, contexts }),
  inject: [ARTICLE_REPOSITORY, ARTICLE_VERSION_REPOSITORY, ARTICLE_IMAGE_REPOSITORY, ARTICLE_VIDEO_REPOSITORY, ARTICLE_CAPTIONS_REPOSITORY, KNOWLEDGE_TOPIC_DIRECTORY, KNOWLEDGE_AUTHOR_DIRECTORY, KNOWLEDGE_PRODUCT_DIRECTORY, KnowledgeAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
});

const reading = <T>(useCase: Type<T> & (new (deps: ArticleReadingDeps) => T)): FactoryProvider<T> => ({
  provide: useCase,
  useFactory: (
    articles: ArticleRepository,
    versions: ArticleVersionRepository,
    videos: ArticleVideoRepository,
    captions: ArticleCaptionsRepository,
    topics: KnowledgeTopicDirectory,
    names: KnowledgeAgentNames,
    authors: KnowledgeAuthorDirectory,
    settings: KnowledgeSettingsRepository,
    pages: AcademyPages,
    courses: CourseRepository,
    lengths: ArticleLengths,
    clock: Clock,
    policy: KnowledgeAccessPolicy,
  ) => new useCase({ articles, versions, videos, captions, topics, names, authors, settings, pages, courses, lengths, clock, policy }),
  inject: [ARTICLE_REPOSITORY, ARTICLE_VERSION_REPOSITORY, ARTICLE_VIDEO_REPOSITORY, ARTICLE_CAPTIONS_REPOSITORY, KNOWLEDGE_TOPIC_DIRECTORY, KNOWLEDGE_AGENT_NAMES, KNOWLEDGE_AUTHOR_DIRECTORY, KNOWLEDGE_SETTINGS_REPOSITORY, AcademyPages, COURSE_REPOSITORY, ArticleLengths, CLOCK, KnowledgeAccessPolicy],
});

const browsing = <T>(useCase: Type<T> & (new (deps: AcademyDeps) => T)): FactoryProvider<T> => ({
  provide: useCase,
  useFactory: (
    articles: ArticleRepository,
    settings: KnowledgeSettingsRepository,
    customers: KnowledgeCustomerSource,
    topics: KnowledgeTopicDirectory,
    courses: CourseRepository,
    exams: ExamRepository,
    progress: LearningProgressStore,
    certificates: CertificateRepository,
    appearances: KnowledgeAppearanceDirectory,
    learningPaths: LearningPathRepository,
    lengths: ArticleLengths,
  ) => new useCase({ articles, settings, customers, topics, courses, exams, progress, certificates, appearances, learningPaths, lengths }),
  inject: [ARTICLE_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY, KNOWLEDGE_CUSTOMER_SOURCE, KNOWLEDGE_TOPIC_DIRECTORY, COURSE_REPOSITORY, EXAM_REPOSITORY, LEARNING_PROGRESS_STORE, CERTIFICATE_REPOSITORY, KNOWLEDGE_APPEARANCE_DIRECTORY, LEARNING_PATH_REPOSITORY, ArticleLengths],
});

const examining = <T>(useCase: Type<T> & (new (deps: AnswerExamDeps) => T)): FactoryProvider<T> => ({
  provide: useCase,
  useFactory: (
    exams: ExamRepository,
    articles: ArticleRepository,
    courses: CourseRepository,
    customers: KnowledgeCustomerSource,
    attempts: ExamAttemptStore,
    progress: LearningProgressStore,
    settings: KnowledgeSettingsRepository,
    readers: KnowledgeReaderDirectory,
    clock: Clock,
    ids: IdGenerator,
    unitOfWork: UnitOfWork,
    learningPaths: LearningPathRepository,
  ) => new useCase({ exams, articles, courses, customers, attempts, progress, settings, readers, clock, ids, unitOfWork, learningPaths, random: () => Math.random() }),
  inject: [EXAM_REPOSITORY, ARTICLE_REPOSITORY, COURSE_REPOSITORY, KNOWLEDGE_CUSTOMER_SOURCE, EXAM_ATTEMPT_STORE, LEARNING_PROGRESS_STORE, KNOWLEDGE_SETTINGS_REPOSITORY, KNOWLEDGE_READER_DIRECTORY, CLOCK, ID_GENERATOR, UNIT_OF_WORK, LEARNING_PATH_REPOSITORY],
});

const certifying = <T>(useCase: Type<T> & (new (deps: CustomerCertificatesDeps) => T)): FactoryProvider<T> => ({
  provide: useCase,
  useFactory: (
    certificates: CertificateRepository,
    articles: ArticleRepository,
    courses: CourseRepository,
    exams: ExamRepository,
    settings: KnowledgeSettingsRepository,
    progress: LearningProgressStore,
    customers: KnowledgeCustomerSource,
    people: KnowledgeReaderNames,
    appearances: KnowledgeAppearanceDirectory,
    calendar: KnowledgeCalendar,
    links: CertificateLinks,
    unitOfWork: UnitOfWork,
    contexts: DomainContextFactory,
    learningPaths: LearningPathRepository,
  ) => new useCase({ learningPaths, certificates, articles, courses, exams, settings, progress, customers, people, appearances, calendar, links, unitOfWork, contexts }),
  inject: [CERTIFICATE_REPOSITORY, ARTICLE_REPOSITORY, COURSE_REPOSITORY, EXAM_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY, LEARNING_PROGRESS_STORE, KNOWLEDGE_CUSTOMER_SOURCE, KNOWLEDGE_READER_NAMES, KNOWLEDGE_APPEARANCE_DIRECTORY, KNOWLEDGE_CALENDAR, CERTIFICATE_LINKS, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, LEARNING_PATH_REPOSITORY],
});

const followingCompany = <T>(useCase: Type<T> & (new (deps: CompanyProgressDeps) => T)): FactoryProvider<T> => ({
  provide: useCase,
  useFactory: (
    articles: ArticleRepository,
    courses: CourseRepository,
    exams: ExamRepository,
    progress: LearningProgressStore,
    settings: KnowledgeSettingsRepository,
    customers: KnowledgeCustomerSource,
    people: CompanyPeopleDirectory,
    learningPaths: LearningPathRepository,
  ) => new useCase({ learningPaths, articles, courses, exams, progress, settings, customers, people }),
  inject: [ARTICLE_REPOSITORY, COURSE_REPOSITORY, EXAM_REPOSITORY, LEARNING_PROGRESS_STORE, KNOWLEDGE_SETTINGS_REPOSITORY, KNOWLEDGE_CUSTOMER_SOURCE, COMPANY_PEOPLE_DIRECTORY, LEARNING_PATH_REPOSITORY],
});

const arranging = <T>(useCase: Type<T> & (new (deps: CourseWritingDeps) => T)): FactoryProvider<T> => ({
  provide: useCase,
  useFactory: (courses: CourseRepository, articles: ArticleRepository, images: ArticleImageRepository, products: KnowledgeProductDirectory, policy: KnowledgeAccessPolicy, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
    new useCase({ courses, articles, images, products, policy, unitOfWork, contexts }),
  inject: [COURSE_REPOSITORY, ARTICLE_REPOSITORY, ARTICLE_IMAGE_REPOSITORY, KNOWLEDGE_PRODUCT_DIRECTORY, KnowledgeAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
});

const arrangingPaths = <T>(useCase: Type<T> & (new (deps: LearningPathWritingDeps) => T)): FactoryProvider<T> => ({
  provide: useCase,
  useFactory: (learningPaths: LearningPathRepository, courses: CourseRepository, products: KnowledgeProductDirectory, policy: KnowledgeAccessPolicy, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
    new useCase({ learningPaths, courses, products, policy, unitOfWork, contexts }),
  inject: [LEARNING_PATH_REPOSITORY, COURSE_REPOSITORY, KNOWLEDGE_PRODUCT_DIRECTORY, KnowledgeAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
});

const sending = <T>(useCase: Type<T> & (new (deps: ArticleVideoDeps & { readonly clock: Clock }) => T)): FactoryProvider<T> => ({
  provide: useCase,
  useFactory: (videos: ArticleVideoRepository, store: Option<ArticleVideoStore>, policy: KnowledgeAccessPolicy, clock: Clock) => new useCase({ videos, store, policy, clock }),
  inject: [ARTICLE_VIDEO_REPOSITORY, ARTICLE_VIDEO_STORE, KnowledgeAccessPolicy, CLOCK],
});

/** The academy listens to its own events, and to one of the tickets, published by `ticketing`: that a customer opened one (ADR-0170 §4, §5, §11). */
@Injectable()
class KnowledgeHandlerRegistration implements OnModuleInit {
  constructor(
    @Inject(EVENT_HANDLER_REGISTRY) private readonly registry: EventHandlerRegistry,
    @Inject(LinkReadingsToTicket) private readonly link: LinkReadingsToTicket,
    @Inject(SettleCourses) private readonly settle: SettleCourses,
  ) {}

  onModuleInit(): void {
    this.registry.register(new ArticleReadingsHandler(this.link));
    this.registry.register(new CoursesHandler(this.settle));
  }
}

/**
 * The knowledge context (ADR-0170 §11): the academy the panel calls «Dojo». Nest wiring only. It and `ticketing` never import each other (a lint rule checks it): what one needs of
 * the other goes through a published event or the panel. What it asks of a product and of an agent comes through ports those contexts implement.
 */
@Module({
  imports: [MongoModule, SharedModule, ProductsModule, IdentityModule, ContactsModule, ProductErasureModule, PersonalDataHoldersModule, SchedulingModule, EventingModule, KnowledgeStoreModule, ...[customerPublicUrlConfig, academyPublicUrlsConfig, apiPublicUrlConfig, captionGeneratorConfig].map((config) => ConfigModule.forFeature(config))],
  controllers: [KnowledgeProductsController, ArticlesController, ArticleImagesController, ArticleVideosController, CaptionGenerationController, ArticleReadingsController, CustomerArticlesController, CustomerAcademyController, CustomerExamsController, CustomerCertificatesController, CustomerCompanyProgressController, CoursesController, LearningPathsController, ExamsController, CertificatesController, PublicCertificatesController],
  providers: [
    { provide: KnowledgeAccessPolicy, useFactory: () => new KnowledgeAccessPolicy() },
    {
      provide: AcademyPages,
      useFactory: (settings: KnowledgeSettingsRepository, portals: AcademyPortalRepository, owners: AcademyPortalOwners, customers: ConfigType<typeof customerPublicUrlConfig>, academy: ConfigType<typeof academyPublicUrlsConfig>) =>
        new AcademyPages({ settings, portals, owners, domains: academyDomainsOf(customers, academy) }),
      inject: [KNOWLEDGE_SETTINGS_REPOSITORY, ACADEMY_PORTAL_REPOSITORY, ACADEMY_PORTAL_OWNERS, customerPublicUrlConfig.KEY, academyPublicUrlsConfig.KEY],
    },
    {
      provide: ListKnowledgeProducts,
      useFactory: (products: KnowledgeProductDirectory, settings: KnowledgeSettingsRepository, policy: KnowledgeAccessPolicy, videos: Option<ArticleVideoStore>, generator: Option<CaptionGenerator>) =>
        new ListKnowledgeProducts(products, settings, policy, { videos: videos.isSome(), captionGenerator: generator.isSome() }),
      inject: [KNOWLEDGE_PRODUCT_DIRECTORY, KNOWLEDGE_SETTINGS_REPOSITORY, KnowledgeAccessPolicy, ARTICLE_VIDEO_STORE, CAPTION_GENERATOR],
    },
    ...[CreateArticle, SaveArticleDraft, DiscardArticleDraft, PublishArticle, ArchiveArticle, RestoreArticle, RenewArticle, ChangeArticleReview].map((useCase) => writing<unknown>(useCase)),
    ...[SaveArticleTranslation, DiscardArticleTranslation, PublishArticleTranslation, ConfirmArticleTranslation, WithdrawArticleTranslation].map((useCase) => writing<unknown>(useCase)),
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
    // ADR-0170 §1: the videos go straight between the browser and their store; here, who may send one and who may watch it.
    {
      provide: StartArticleVideo,
      useFactory: (
        videos: ArticleVideoRepository,
        store: Option<ArticleVideoStore>,
        scheduler: Scheduler,
        products: KnowledgeProductDirectory,
        policy: KnowledgeAccessPolicy,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
      ) => new StartArticleVideo({ videos, store, scheduler, products, policy, unitOfWork, contexts }),
      inject: [ARTICLE_VIDEO_REPOSITORY, ARTICLE_VIDEO_STORE, SCHEDULER, KNOWLEDGE_PRODUCT_DIRECTORY, KnowledgeAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    ...[AddressArticleVideoUpload, CompleteArticleVideo].map((useCase) => sending<unknown>(useCase)),
    {
      provide: WatchArticleVideo,
      useFactory: (articles: ArticleRepository, videos: ArticleVideoRepository, store: Option<ArticleVideoStore>, policy: KnowledgeAccessPolicy) => new WatchArticleVideo({ articles, videos, store, policy }),
      inject: [ARTICLE_REPOSITORY, ARTICLE_VIDEO_REPOSITORY, ARTICLE_VIDEO_STORE, KnowledgeAccessPolicy],
    },
    {
      provide: AddArticleCaptions,
      useFactory: (captions: ArticleCaptionsRepository, videos: ArticleVideoRepository, scheduler: Scheduler, policy: KnowledgeAccessPolicy, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
        new AddArticleCaptions({ captions, videos, scheduler, policy, unitOfWork, contexts }),
      inject: [ARTICLE_CAPTIONS_REPOSITORY, ARTICLE_VIDEO_REPOSITORY, SCHEDULER, KnowledgeAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: ReadArticleCaptions,
      useFactory: (captions: ArticleCaptionsRepository, articles: ArticleRepository, policy: KnowledgeAccessPolicy) => new ReadArticleCaptions({ captions, articles, policy }),
      inject: [ARTICLE_CAPTIONS_REPOSITORY, ARTICLE_REPOSITORY, KnowledgeAccessPolicy],
    },
    // ADR-0179 §7: the subtitles a service writes, where whoever installs connected one.
    { provide: CAPTION_GENERATOR, useFactory: (config: ConfigType<typeof captionGeneratorConfig>) => captionGeneratorOf(config), inject: [captionGeneratorConfig.KEY] },
    {
      provide: GenerateArticleCaptions,
      useFactory: (
        generations: CaptionGenerationRepository,
        videos: ArticleVideoRepository,
        generator: Option<CaptionGenerator>,
        policy: KnowledgeAccessPolicy,
        scheduler: Scheduler,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
        clock: Clock,
      ) => new GenerateArticleCaptions({ generations, videos, generator, policy, scheduler, unitOfWork, contexts, clock }),
      inject: [CAPTION_GENERATION_REPOSITORY, ARTICLE_VIDEO_REPOSITORY, CAPTION_GENERATOR, KnowledgeAccessPolicy, SCHEDULER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, CLOCK],
    },
    {
      provide: ReadCaptionGeneration,
      useFactory: (generations: CaptionGenerationRepository, captions: ArticleCaptionsRepository, policy: KnowledgeAccessPolicy, clock: Clock) => new ReadCaptionGeneration({ generations, captions, policy, clock }),
      inject: [CAPTION_GENERATION_REPOSITORY, ARTICLE_CAPTIONS_REPOSITORY, KnowledgeAccessPolicy, CLOCK],
    },
    {
      provide: DiscardCaptionGeneration,
      useFactory: (generations: CaptionGenerationRepository, policy: KnowledgeAccessPolicy) => new DiscardCaptionGeneration({ generations, policy }),
      inject: [CAPTION_GENERATION_REPOSITORY, KnowledgeAccessPolicy],
    },
    {
      provide: WriteGeneratedCaptions,
      useFactory: (
        generations: CaptionGenerationRepository,
        videos: ArticleVideoRepository,
        captions: ArticleCaptionsRepository,
        generator: Option<CaptionGenerator>,
        scheduler: Scheduler,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
        clock: Clock,
      ) => new WriteGeneratedCaptions({ generations, videos, captions, generator, scheduler, unitOfWork, contexts, clock, logger: new NestAppLogger(WriteGeneratedCaptions.name) }),
      inject: [CAPTION_GENERATION_REPOSITORY, ARTICLE_VIDEO_REPOSITORY, ARTICLE_CAPTIONS_REPOSITORY, CAPTION_GENERATOR, SCHEDULER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, CLOCK],
    },
    {
      provide: ARTICLE_FILE_SWEEPS,
      useFactory: (
        images: ArticleImageRepository,
        imageStore: ArticleImageStore,
        videos: ArticleVideoRepository,
        videoStore: Option<ArticleVideoStore>,
        captions: ArticleCaptionsRepository,
        articles: ArticleRepository,
        versions: ArticleVersionRepository,
        courses: CourseRepository,
        clock: Clock,
      ): Record<ArticleFileKind, SweepUnusedArticleFiles> => {
        const shared = { articles, versions, courses, clock, logger: new NestAppLogger(SweepUnusedArticleFiles.name) };
        return {
          image: new SweepUnusedArticleFiles({ ...shared, kind: 'image', files: images, store: imageStore }),
          video: new SweepUnusedArticleFiles({ ...shared, kind: 'video', files: videos, store: videoStore.isSome() ? videoStore.unwrap() : undefined }),
          captions: new SweepUnusedArticleFiles({ ...shared, kind: 'captions', files: captions, store: NO_BYTES }),
        };
      },
      inject: [ARTICLE_IMAGE_REPOSITORY, ARTICLE_IMAGE_STORE, ARTICLE_VIDEO_REPOSITORY, ARTICLE_VIDEO_STORE, ARTICLE_CAPTIONS_REPOSITORY, ARTICLE_REPOSITORY, ARTICLE_VERSION_REPOSITORY, COURSE_REPOSITORY, CLOCK],
    },
    {
      provide: GetKnowledgeSettings,
      useFactory: (settings: KnowledgeSettingsRepository, links: CertificateLinks, pages: AcademyPages, appearances: KnowledgeAppearanceDirectory, policy: KnowledgeAccessPolicy) =>
        new GetKnowledgeSettings({ settings, links, pages, appearances, policy }),
      inject: [KNOWLEDGE_SETTINGS_REPOSITORY, CERTIFICATE_LINKS, AcademyPages, KNOWLEDGE_APPEARANCE_DIRECTORY, KnowledgeAccessPolicy],
    },
    {
      provide: ChangeKnowledgeSettings,
      useFactory: (settings: KnowledgeSettingsRepository, products: KnowledgeProductDirectory, appearances: KnowledgeAppearanceDirectory, policy: KnowledgeAccessPolicy, contexts: DomainContextFactory) =>
        new ChangeKnowledgeSettings({ settings, products, appearances, policy, contexts }),
      inject: [KNOWLEDGE_SETTINGS_REPOSITORY, KNOWLEDGE_PRODUCT_DIRECTORY, KNOWLEDGE_APPEARANCE_DIRECTORY, KnowledgeAccessPolicy, DOMAIN_CONTEXT_FACTORY],
    },
    // ADR-0170 §4: what a customer gets of the academy. The words of the articles stay in this process, so what they write is never searched for in the database.
    // ADR-0178 §1: how long the published articles take, worked out once per publication.
    { provide: ArticleLengths, useFactory: (articles: ArticleRepository, videos: ArticleVideoRepository) => new ArticleLengths(articles, videos), inject: [ARTICLE_REPOSITORY, ARTICLE_VIDEO_REPOSITORY] },
    { provide: ArticleTermIndex, useFactory: (articles: ArticleRepository) => new ArticleTermIndex(articles), inject: [ARTICLE_REPOSITORY] },
    {
      provide: SuggestArticles,
      useFactory: (articles: ArticleRepository, settings: KnowledgeSettingsRepository, customers: KnowledgeCustomerSource, topics: KnowledgeTopicDirectory, terms: ArticleTermIndex, clock: Clock) =>
        new SuggestArticles({ articles, settings, customers, topics, terms, clock }),
      inject: [ARTICLE_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY, KNOWLEDGE_CUSTOMER_SOURCE, KNOWLEDGE_TOPIC_DIRECTORY, ArticleTermIndex, CLOCK],
    },
    ...[GetAcademy, GetAcademySection].map((useCase) => browsing<unknown>(useCase)),
    ...[ListCompanyPeople, GetCompanyPerson, ListCompanySubjects, GetCompanySubject].map((useCase) => followingCompany<unknown>(useCase)),
    { provide: SpokenWordIndex, useFactory: (captions: ArticleCaptionsRepository) => new SpokenWordIndex(captions), inject: [ARTICLE_CAPTIONS_REPOSITORY] },
    { provide: ARTICLE_SEARCH, useFactory: (articles: ArticleRepository, terms: ArticleTermIndex, spoken: SpokenWordIndex): ArticleSearch => new MemoryArticleSearch(articles, terms, spoken), inject: [ARTICLE_REPOSITORY, ArticleTermIndex, SpokenWordIndex] },
    {
      provide: SearchAcademy,
      useFactory: (
        articles: ArticleRepository,
        settings: KnowledgeSettingsRepository,
        customers: KnowledgeCustomerSource,
        topics: KnowledgeTopicDirectory,
        courses: CourseRepository,
        exams: ExamRepository,
        progress: LearningProgressStore,
        search: ArticleSearch,
        lengths: ArticleLengths,
        clock: Clock,
      ) => new SearchAcademy({ articles, settings, customers, topics, courses, exams, progress, search, lengths, clock }),
      inject: [ARTICLE_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY, KNOWLEDGE_CUSTOMER_SOURCE, KNOWLEDGE_TOPIC_DIRECTORY, COURSE_REPOSITORY, EXAM_REPOSITORY, LEARNING_PROGRESS_STORE, ARTICLE_SEARCH, ArticleLengths, CLOCK],
    },
    {
      provide: ListArticleLinks,
      useFactory: (articles: ArticleRepository, pages: AcademyPages, products: KnowledgeProductDirectory, topics: KnowledgeTopicDirectory, search: ArticleSearch, policy: KnowledgeAccessPolicy, clock: Clock) =>
        new ListArticleLinks({ articles, pages, products, topics, search, policy, clock }),
      inject: [ARTICLE_REPOSITORY, AcademyPages, KNOWLEDGE_PRODUCT_DIRECTORY, KNOWLEDGE_TOPIC_DIRECTORY, ARTICLE_SEARCH, KnowledgeAccessPolicy, CLOCK],
    },
    {
      provide: GetCustomerArticle,
      useFactory: (articles: ArticleRepository, customers: KnowledgeCustomerSource, progress: LearningProgressStore, exams: ExamRepository, settings: KnowledgeSettingsRepository, videos: ArticleVideoRepository, captions: ArticleCaptionsRepository, topics: KnowledgeTopicDirectory) =>
        new GetCustomerArticle({ articles, customers, progress, exams, settings, videos, captions, topics }),
      inject: [ARTICLE_REPOSITORY, KNOWLEDGE_CUSTOMER_SOURCE, LEARNING_PROGRESS_STORE, EXAM_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY, ARTICLE_VIDEO_REPOSITORY, ARTICLE_CAPTIONS_REPOSITORY, KNOWLEDGE_TOPIC_DIRECTORY],
    },
    {
      provide: ReadCustomerArticleImage,
      useFactory: (articles: ArticleRepository, customers: KnowledgeCustomerSource, images: ReadArticleImage) => new ReadCustomerArticleImage({ articles, customers, images }),
      inject: [ARTICLE_REPOSITORY, KNOWLEDGE_CUSTOMER_SOURCE, ReadArticleImage],
    },
    {
      provide: WatchCustomerArticleVideo,
      useFactory: (articles: ArticleRepository, customers: KnowledgeCustomerSource, videos: WatchArticleVideo) => new WatchCustomerArticleVideo({ articles, customers, videos }),
      inject: [ARTICLE_REPOSITORY, KNOWLEDGE_CUSTOMER_SOURCE, WatchArticleVideo],
    },
    {
      provide: ReadCustomerArticleCaptions,
      useFactory: (articles: ArticleRepository, customers: KnowledgeCustomerSource, captions: ArticleCaptionsRepository) => new ReadCustomerArticleCaptions({ articles, customers, captions }),
      inject: [ARTICLE_REPOSITORY, KNOWLEDGE_CUSTOMER_SOURCE, ARTICLE_CAPTIONS_REPOSITORY],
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
    {
      provide: ListContactReadings,
      useFactory: (readings: ArticleReadingStore, progress: LearningProgressStore, articles: ArticleRepository, versions: ArticleVersionRepository) => new ListContactReadings({ readings, progress, articles, versions }),
      inject: [ARTICLE_READING_STORE, LEARNING_PROGRESS_STORE, ARTICLE_REPOSITORY, ARTICLE_VERSION_REPOSITORY],
    },
    {
      provide: ListReaderData,
      useFactory: (readings: ArticleReadingStore, progress: LearningProgressStore, attempts: ExamAttemptStore, certificates: CertificateRepository, policy: KnowledgeAccessPolicy) =>
        new ListReaderData({ readings, progress, attempts, certificates, policy }),
      inject: [ARTICLE_READING_STORE, LEARNING_PROGRESS_STORE, EXAM_ATTEMPT_STORE, CERTIFICATE_REPOSITORY, KnowledgeAccessPolicy],
    },
    {
      provide: EraseReader,
      useFactory: (
        readings: ArticleReadingStore,
        progress: LearningProgressStore,
        attempts: ExamAttemptStore,
        certificates: CertificateRepository,
        products: KnowledgeProductDirectory,
        policy: KnowledgeAccessPolicy,
        events: EventRecorder,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
      ) => new EraseReader({ readings, progress, attempts, certificates, products, policy, events, unitOfWork, contexts }),
      inject: [ARTICLE_READING_STORE, LEARNING_PROGRESS_STORE, EXAM_ATTEMPT_STORE, CERTIFICATE_REPOSITORY, KNOWLEDGE_PRODUCT_DIRECTORY, KnowledgeAccessPolicy, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    // ADR-0170 §5: the courses, put together by the editors and gone through by the customers.
    ...[CreateCourse, ChangeCourse, PublishCourse, ArchiveCourse, RestoreCourse].map((useCase) => arranging<unknown>(useCase)),
    {
      provide: ListCourses,
      useFactory: (courses: CourseRepository, articles: ArticleRepository, lengths: ArticleLengths, progress: LearningProgressStore, exams: ExamRepository, names: KnowledgeAgentNames, policy: KnowledgeAccessPolicy) =>
        new ListCourses({ courses, articles, lengths, progress, exams, names, policy }),
      inject: [COURSE_REPOSITORY, ARTICLE_REPOSITORY, ArticleLengths, LEARNING_PROGRESS_STORE, EXAM_REPOSITORY, KNOWLEDGE_AGENT_NAMES, KnowledgeAccessPolicy],
    },
    {
      provide: GetCourse,
      useFactory: (courses: CourseRepository, names: KnowledgeAgentNames, policy: KnowledgeAccessPolicy) => new GetCourse({ courses, names, policy }),
      inject: [COURSE_REPOSITORY, KNOWLEDGE_AGENT_NAMES, KnowledgeAccessPolicy],
    },
    {
      provide: ListArticleCompleters,
      useFactory: (articles: ArticleRepository, progress: LearningProgressStore, people: KnowledgeReaderNames, certificates: CertificateRepository, policy: KnowledgeAccessPolicy) =>
        new ListArticleCompleters({ articles, progress, people, certificates, policy }),
      inject: [ARTICLE_REPOSITORY, LEARNING_PROGRESS_STORE, KNOWLEDGE_READER_NAMES, CERTIFICATE_REPOSITORY, KnowledgeAccessPolicy],
    },
    {
      provide: ListCourseCompleters,
      useFactory: (courses: CourseRepository, progress: LearningProgressStore, people: KnowledgeReaderNames, certificates: CertificateRepository, policy: KnowledgeAccessPolicy) =>
        new ListCourseCompleters({ courses, progress, people, certificates, policy }),
      inject: [COURSE_REPOSITORY, LEARNING_PROGRESS_STORE, KNOWLEDGE_READER_NAMES, CERTIFICATE_REPOSITORY, KnowledgeAccessPolicy],
    },
    // ADR-0177 §3: the paths of courses.
    ...[CreateLearningPath, ChangeLearningPath, PublishLearningPath, ArchiveLearningPath, RestoreLearningPath].map((useCase) => arrangingPaths<unknown>(useCase)),
    {
      provide: ListLearningPaths,
      useFactory: (learningPaths: LearningPathRepository, progress: LearningProgressStore, names: KnowledgeAgentNames, policy: KnowledgeAccessPolicy) => new ListLearningPaths({ learningPaths, progress, names, policy }),
      inject: [LEARNING_PATH_REPOSITORY, LEARNING_PROGRESS_STORE, KNOWLEDGE_AGENT_NAMES, KnowledgeAccessPolicy],
    },
    {
      provide: GetLearningPath,
      useFactory: (learningPaths: LearningPathRepository, names: KnowledgeAgentNames, policy: KnowledgeAccessPolicy) => new GetLearningPath({ learningPaths, names, policy }),
      inject: [LEARNING_PATH_REPOSITORY, KNOWLEDGE_AGENT_NAMES, KnowledgeAccessPolicy],
    },
    {
      provide: ListLearningPathCompleters,
      useFactory: (learningPaths: LearningPathRepository, progress: LearningProgressStore, people: KnowledgeReaderNames, certificates: CertificateRepository, policy: KnowledgeAccessPolicy) =>
        new ListLearningPathCompleters({ learningPaths, progress, people, certificates, policy }),
      inject: [LEARNING_PATH_REPOSITORY, LEARNING_PROGRESS_STORE, KNOWLEDGE_READER_NAMES, CERTIFICATE_REPOSITORY, KnowledgeAccessPolicy],
    },
    {
      provide: GetCustomerLearningPath,
      useFactory: (articles: ArticleRepository, courses: CourseRepository, learningPaths: LearningPathRepository, exams: ExamRepository, settings: KnowledgeSettingsRepository, progress: LearningProgressStore, customers: KnowledgeCustomerSource, appearances: KnowledgeAppearanceDirectory, lengths: ArticleLengths) =>
        new GetCustomerLearningPath({ articles, courses, learningPaths, exams, settings, progress, customers, appearances, lengths }),
      inject: [ARTICLE_REPOSITORY, COURSE_REPOSITORY, LEARNING_PATH_REPOSITORY, EXAM_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY, LEARNING_PROGRESS_STORE, KNOWLEDGE_CUSTOMER_SOURCE, KNOWLEDGE_APPEARANCE_DIRECTORY, ArticleLengths],
    },
    {
      provide: GetCustomerCourse,
      useFactory: (articles: ArticleRepository, courses: CourseRepository, exams: ExamRepository, settings: KnowledgeSettingsRepository, progress: LearningProgressStore, customers: KnowledgeCustomerSource, appearances: KnowledgeAppearanceDirectory, lengths: ArticleLengths) =>
        new GetCustomerCourse({ articles, courses, exams, settings, progress, customers, appearances, lengths }),
      inject: [ARTICLE_REPOSITORY, COURSE_REPOSITORY, EXAM_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY, LEARNING_PROGRESS_STORE, KNOWLEDGE_CUSTOMER_SOURCE, KNOWLEDGE_APPEARANCE_DIRECTORY, ArticleLengths],
    },
    {
      provide: ReadCustomerCourseImage,
      useFactory: (articles: ArticleRepository, courses: CourseRepository, customers: KnowledgeCustomerSource, images: ReadArticleImage) => new ReadCustomerCourseImage({ articles, courses, customers, images }),
      inject: [ARTICLE_REPOSITORY, COURSE_REPOSITORY, KNOWLEDGE_CUSTOMER_SOURCE, ReadArticleImage],
    },
    {
      provide: CompleteArticle,
      useFactory: (
        articles: ArticleRepository,
        courses: CourseRepository,
        exams: ExamRepository,
        progress: LearningProgressStore,
        customers: KnowledgeCustomerSource,
        readers: KnowledgeReaderDirectory,
        clock: Clock,
        ids: IdGenerator,
        learningPaths: LearningPathRepository,
      ) => new CompleteArticle({ articles, courses, exams, progress, customers, readers, clock, ids, learningPaths }),
      inject: [ARTICLE_REPOSITORY, COURSE_REPOSITORY, EXAM_REPOSITORY, LEARNING_PROGRESS_STORE, KNOWLEDGE_CUSTOMER_SOURCE, KNOWLEDGE_READER_DIRECTORY, CLOCK, ID_GENERATOR, LEARNING_PATH_REPOSITORY],
    },
    {
      provide: SettleCourses,
      useFactory: (articles: ArticleRepository, courses: CourseRepository, exams: ExamRepository, progress: LearningProgressStore, learningPaths: LearningPathRepository) => new SettleCourses({ articles, courses, exams, progress, learningPaths }),
      inject: [ARTICLE_REPOSITORY, COURSE_REPOSITORY, EXAM_REPOSITORY, LEARNING_PROGRESS_STORE, LEARNING_PATH_REPOSITORY],
    },
    // ADR-0170 §6: the exams, written by the editors and taken by the customers. What is right in one never leaves for a customer.
    {
      provide: GetExam,
      useFactory: (articles: ArticleRepository, courses: CourseRepository, exams: ExamRepository, attempts: ExamAttemptStore, names: KnowledgeAgentNames, policy: KnowledgeAccessPolicy) =>
        new GetExam({ articles, courses, exams, attempts, names, policy }),
      inject: [ARTICLE_REPOSITORY, COURSE_REPOSITORY, EXAM_REPOSITORY, EXAM_ATTEMPT_STORE, KNOWLEDGE_AGENT_NAMES, KnowledgeAccessPolicy],
    },
    {
      provide: SaveExam,
      useFactory: (articles: ArticleRepository, courses: CourseRepository, exams: ExamRepository, policy: KnowledgeAccessPolicy, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
        new SaveExam({ articles, courses, exams, policy, unitOfWork, contexts }),
      inject: [ARTICLE_REPOSITORY, COURSE_REPOSITORY, EXAM_REPOSITORY, KnowledgeAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: ListExamPassers,
      useFactory: (articles: ArticleRepository, courses: CourseRepository, progress: LearningProgressStore, people: KnowledgeReaderNames, certificates: CertificateRepository, policy: KnowledgeAccessPolicy) =>
        new ListExamPassers({ articles, courses, progress, people, certificates, policy }),
      inject: [ARTICLE_REPOSITORY, COURSE_REPOSITORY, LEARNING_PROGRESS_STORE, KNOWLEDGE_READER_NAMES, CERTIFICATE_REPOSITORY, KnowledgeAccessPolicy],
    },
    ...[GetCustomerExam, AnswerExam].map((useCase) => examining<unknown>(useCase)),
    // ADR-0170 §7: the certificates, which each customer opens and an editor annuls.
    ...[ListCustomerCertificates, OpenCertificate, CorrectCertificateName, ShareCertificate].map((useCase) => certifying<unknown>(useCase)),
    {
      provide: AnnulCertificate,
      useFactory: (certificates: CertificateRepository, policy: KnowledgeAccessPolicy, contexts: DomainContextFactory) => new AnnulCertificate({ certificates, policy, contexts }),
      inject: [CERTIFICATE_REPOSITORY, KnowledgeAccessPolicy, DOMAIN_CONTEXT_FACTORY],
    },
    // ADR-0170 §7, §8: the page of the ones that are public, at the address for the customers when the installation has one.
    {
      provide: CERTIFICATE_LINKS,
      useFactory: (customers: ConfigType<typeof customerPublicUrlConfig>, api: ConfigType<typeof apiPublicUrlConfig>): CertificateLinks => new CryptoCertificateLinks(customers.url, api.publicUrl),
      inject: [customerPublicUrlConfig.KEY, apiPublicUrlConfig.KEY],
    },
    { provide: CERTIFICATE_PAGE_RATE_LIMITER, useFactory: (clock: Clock): RateLimiter => new InMemoryRateLimiter(clock, CERTIFICATE_PAGE_RATE_LIMIT), inject: [CLOCK] },
    {
      provide: GetCertificatePage,
      useFactory: (certificates: CertificateRepository, settings: KnowledgeSettingsRepository, products: KnowledgeProductDirectory, appearances: KnowledgeAppearanceDirectory, links: CertificateLinks) =>
        new GetCertificatePage({ certificates, settings, products, appearances, links }),
      inject: [CERTIFICATE_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY, KNOWLEDGE_PRODUCT_DIRECTORY, KNOWLEDGE_PUBLIC_PAGE_APPEARANCE_DIRECTORY, CERTIFICATE_LINKS],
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
      useFactory: (articles: ArticleRepository, settings: KnowledgeSettingsRepository, readings: ArticleReadingStore, showings: ArticleShowingStore, policy: KnowledgeAccessPolicy, clock: Clock) =>
        new GetArticleIndicators({ articles, settings, readings, showings, policy, clock }),
      inject: [ARTICLE_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY, ARTICLE_READING_STORE, ARTICLE_SHOWING_STORE, KnowledgeAccessPolicy, CLOCK],
    },
    KnowledgeHandlerRegistration,
    KnowledgeTaskRegistration,
    // ADR-0191 §4: who erases a person from the academy.
    personalDataHolderRegistration(
      'knowledge',
      (tenants: TenantContext, readings: Model<ArticleReadingDoc>, attempts: Model<ExamAttemptDoc>, progress: Model<LearningProgressDoc>, certificates: Model<CertificateDoc>) =>
        knowledgePersonalDataHolder({
          readings: new TenantScopedCollection(readings, tenants),
          attempts: new TenantScopedCollection(attempts, tenants),
          progress: new TenantScopedCollection(progress, tenants),
          certificates: new TenantScopedCollection(certificates, tenants),
        }),
      [TENANT_CONTEXT, ARTICLE_READING_MODEL, EXAM_ATTEMPT_MODEL, LEARNING_PROGRESS_MODEL, CERTIFICATE_MODEL],
    ),
    // ADR-0191 §3: what the academy tells of a person.
    personDataSourceRegistration(
      'knowledge',
      (tenants: TenantContext, readings: Model<ArticleReadingDoc>, attempts: Model<ExamAttemptDoc>, progress: Model<LearningProgressDoc>, certificates: Model<CertificateDoc>, articles: Model<ArticleDoc>, courses: Model<CourseDoc>, paths: Model<LearningPathDoc>) =>
        new KnowledgePersonDataSource({
          readings: new TenantScopedCollection(readings, tenants),
          attempts: new TenantScopedCollection(attempts, tenants),
          progress: new TenantScopedCollection(progress, tenants),
          certificates: new TenantScopedCollection(certificates, tenants),
          articles: new TenantScopedCollection(articles, tenants),
          courses: new TenantScopedCollection(courses, tenants),
          paths: new TenantScopedCollection(paths, tenants),
        }),
      [TENANT_CONTEXT, ARTICLE_READING_MODEL, EXAM_ATTEMPT_MODEL, LEARNING_PROGRESS_MODEL, CERTIFICATE_MODEL, ARTICLE_MODEL, COURSE_MODEL, LEARNING_PATH_MODEL],
    ),
    // ADR-0115 §3: what the academy keeps of a product that is deleted.
    productEraserRegistration(
      'knowledge',
      (
        articles: Model<ArticleDoc>,
        versions: Model<ArticleVersionDoc>,
        editors: Model<ArticleEditorDoc>,
        images: Model<ArticleImageDoc>,
        videos: Model<ArticleVideoDoc>,
        captions: Model<ArticleCaptionsDoc>,
        settings: Model<KnowledgeSettingsDoc>,
        portals: Model<AcademyPortalDoc>,
        readings: Model<ArticleReadingDoc>,
        showings: Model<ArticleShowingDoc>,
        courses: Model<CourseDoc>,
        learningPaths: Model<LearningPathDoc>,
        progress: Model<LearningProgressDoc>,
        exams: Model<ExamDoc>,
        attempts: Model<ExamAttemptDoc>,
        certificates: Model<CertificateDoc>,
        imageStore: ArticleImageStore,
        videoStore: Option<ArticleVideoStore>,
        tenants: TenantContext,
      ) =>
        new KnowledgeProductEraser({
          articles: new TenantScopedCollection(articles, tenants),
          versions: new TenantScopedCollection(versions, tenants),
          editors: new TenantScopedCollection(editors, tenants),
          images: new TenantScopedCollection(images, tenants),
          videos: new TenantScopedCollection(videos, tenants),
          captions: new TenantScopedCollection(captions, tenants),
          settings: new TenantScopedCollection(settings, tenants),
          portals: new TenantScopedCollection(portals, tenants),
          readings: new TenantScopedCollection(readings, tenants),
          showings: new TenantScopedCollection(showings, tenants),
          courses: new TenantScopedCollection(courses, tenants),
          learningPaths: new TenantScopedCollection(learningPaths, tenants),
          progress: new TenantScopedCollection(progress, tenants),
          exams: new TenantScopedCollection(exams, tenants),
          attempts: new TenantScopedCollection(attempts, tenants),
          certificates: new TenantScopedCollection(certificates, tenants),
          imageStore,
          videoStore,
          logger: new NestAppLogger(KnowledgeProductEraser.name),
        }),
      [
        ARTICLE_MODEL,
        ARTICLE_VERSION_MODEL,
        ARTICLE_EDITOR_MODEL,
        ARTICLE_IMAGE_MODEL,
        ARTICLE_VIDEO_MODEL,
        ARTICLE_CAPTIONS_MODEL,
        KNOWLEDGE_SETTINGS_MODEL,
        ACADEMY_PORTAL_MODEL,
        ARTICLE_READING_MODEL,
        ARTICLE_SHOWING_MODEL,
        COURSE_MODEL,
        LEARNING_PATH_MODEL,
        LEARNING_PROGRESS_MODEL,
        EXAM_MODEL,
        EXAM_ATTEMPT_MODEL,
        CERTIFICATE_MODEL,
        ARTICLE_IMAGE_STORE,
        ARTICLE_VIDEO_STORE,
        TENANT_CONTEXT,
      ],
    ),
  ],
})
export class KnowledgeModule {}
