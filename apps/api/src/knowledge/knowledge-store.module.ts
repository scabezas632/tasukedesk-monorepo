import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { knowledgeEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { CUSTOMER_PORTALS } from '../contacts/contacts.tokens.js';
import { ARTICLE_SUGGESTION_SWITCH, TOPIC_ARTICLE_REFERENCES } from '../products/products.tokens.js';
import { attachmentStoreConfig } from '../shared/infrastructure/attachment-store/attachment-store.config.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { AGGREGATE_WRITER, EVENT_SCHEMA_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import type { EventSchemaRegistry } from '../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { TENANT_MODELS } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { Clock } from '../shared/kernel/clock.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK } from '../shared/shared.tokens.js';
import type { ArticleReadingStore } from './application/ports/article-reading.store.js';
import type { ArticleShowingStore } from './application/ports/article-showing.store.js';
import type { ExamAttemptStore } from './application/ports/exam-attempt.store.js';
import type { LearningProgressStore } from './application/ports/learning-progress.store.js';
import type { AcademyPortalRepository } from './domain/academy-portal.repository.js';
import type { ArticleRepository } from './domain/article.repository.js';
import type { CertificateRepository } from './domain/certificate.repository.js';
import type { ExamRepository } from './domain/exam.repository.js';
import type { KnowledgeSettingsRepository } from './domain/knowledge-settings.repository.js';
import type { CourseRepository } from './domain/course.repository.js';
import { articleImageStoreOf } from './infrastructure/article-images/article-image-store.factory.js';
import { ArticleTopicReferences } from './infrastructure/article-topic-references.js';
import { articleVideoStoreConfig, articleVideoStoreOf } from './infrastructure/article-videos/article-video-store.config.js';
import { AcademyCustomerPortals } from './infrastructure/academy-customer-portals.js';
import { KnowledgeArticleSuggestionSwitch } from './infrastructure/knowledge-article-suggestion.switch.js';
import { AcademyPortalSchema } from './infrastructure/persistence/academy-portal.schema.js';
import type { AcademyPortalDoc } from './infrastructure/persistence/academy-portal.schema.js';
import { ArticleCaptionsSchema } from './infrastructure/persistence/article-captions.schema.js';
import type { ArticleCaptionsDoc } from './infrastructure/persistence/article-captions.schema.js';
import { ArticleImageSchema } from './infrastructure/persistence/article-image.schema.js';
import type { ArticleImageDoc } from './infrastructure/persistence/article-image.schema.js';
import { ArticleReadingSchema } from './infrastructure/persistence/article-reading.schema.js';
import type { ArticleReadingDoc } from './infrastructure/persistence/article-reading.schema.js';
import { ArticleShowingSchema } from './infrastructure/persistence/article-showing.schema.js';
import type { ArticleShowingDoc } from './infrastructure/persistence/article-showing.schema.js';
import { ArticleVideoSchema } from './infrastructure/persistence/article-video.schema.js';
import type { ArticleVideoDoc } from './infrastructure/persistence/article-video.schema.js';
import { ArticleEditorSchema, ArticleSchema, ArticleVersionSchema } from './infrastructure/persistence/article.schema.js';
import type { ArticleDoc, ArticleEditorDoc, ArticleVersionDoc } from './infrastructure/persistence/article.schema.js';
import { CertificateSchema } from './infrastructure/persistence/certificate.schema.js';
import type { CertificateDoc } from './infrastructure/persistence/certificate.schema.js';
import { ExamAttemptSchema } from './infrastructure/persistence/exam-attempt.schema.js';
import type { ExamAttemptDoc } from './infrastructure/persistence/exam-attempt.schema.js';
import { ExamSchema } from './infrastructure/persistence/exam.schema.js';
import type { ExamDoc } from './infrastructure/persistence/exam.schema.js';
import { KnowledgeSettingsSchema } from './infrastructure/persistence/knowledge-settings.schema.js';
import type { KnowledgeSettingsDoc } from './infrastructure/persistence/knowledge-settings.schema.js';
import { CourseSchema } from './infrastructure/persistence/course.schema.js';
import type { CourseDoc } from './infrastructure/persistence/course.schema.js';
import type { LearningPathRepository } from './domain/learning-path.repository.js';
import { LearningPathSchema } from './infrastructure/persistence/learning-path.schema.js';
import type { LearningPathDoc } from './infrastructure/persistence/learning-path.schema.js';
import { MongoLearningPathRepository } from './infrastructure/persistence/mongo-learning-path.repository.js';
import { LearningProgressSchema } from './infrastructure/persistence/learning-progress.schema.js';
import type { LearningProgressDoc } from './infrastructure/persistence/learning-progress.schema.js';
import { MongoAcademyPortalRepository } from './infrastructure/persistence/mongo-academy-portal.repository.js';
import { MongoArticleEditingStore } from './infrastructure/persistence/mongo-article-editing.store.js';
import { MongoArticleImageRepository } from './infrastructure/persistence/mongo-article-image.repository.js';
import { MongoArticleReadingStore } from './infrastructure/persistence/mongo-article-reading.store.js';
import { MongoArticleShowingStore } from './infrastructure/persistence/mongo-article-showing.store.js';
import { MongoArticleCaptionsRepository } from './infrastructure/persistence/mongo-article-captions.repository.js';
import { MongoArticleVideoRepository } from './infrastructure/persistence/mongo-article-video.repository.js';
import { MongoCaptionGenerationRepository } from './infrastructure/persistence/mongo-caption-generation.repository.js';
import { MongoArticleRepository, MongoArticleVersionRepository } from './infrastructure/persistence/mongo-article.repository.js';
import { MongoCertificateRepository } from './infrastructure/persistence/mongo-certificate.repository.js';
import { MongoExamAttemptStore } from './infrastructure/persistence/mongo-exam-attempt.store.js';
import { MongoExamRepository } from './infrastructure/persistence/mongo-exam.repository.js';
import { MongoKnowledgeSettingsRepository } from './infrastructure/persistence/mongo-knowledge-settings.repository.js';
import { MongoCourseRepository } from './infrastructure/persistence/mongo-course.repository.js';
import { MongoLearningProgressStore } from './infrastructure/persistence/mongo-learning-progress.store.js';
import {
  ACADEMY_PORTAL_MODEL,
  ACADEMY_PORTAL_REPOSITORY,
  ARTICLE_EDITING_STORE,
  ARTICLE_EDITOR_MODEL,
  ARTICLE_IMAGE_MODEL,
  ARTICLE_IMAGE_REPOSITORY,
  ARTICLE_IMAGE_STORE,
  ARTICLE_MODEL,
  ARTICLE_READING_MODEL,
  ARTICLE_READING_STORE,
  ARTICLE_REPOSITORY,
  ARTICLE_SHOWING_MODEL,
  ARTICLE_SHOWING_STORE,
  ARTICLE_VERSION_MODEL,
  ARTICLE_VERSION_REPOSITORY,
  ARTICLE_CAPTIONS_MODEL,
  ARTICLE_CAPTIONS_REPOSITORY,
  ARTICLE_VIDEO_MODEL,
  ARTICLE_VIDEO_REPOSITORY,
  ARTICLE_VIDEO_STORE,
  CAPTION_GENERATION_REPOSITORY,
  CERTIFICATE_MODEL,
  CERTIFICATE_REPOSITORY,
  EXAM_ATTEMPT_MODEL,
  EXAM_ATTEMPT_STORE,
  EXAM_MODEL,
  EXAM_REPOSITORY,
  KNOWLEDGE_SETTINGS_MODEL,
  KNOWLEDGE_SETTINGS_REPOSITORY,
  COURSE_MODEL,
  COURSE_REPOSITORY,
  LEARNING_PATH_MODEL,
  LEARNING_PATH_REPOSITORY,
  LEARNING_PROGRESS_MODEL,
  LEARNING_PROGRESS_STORE,
} from './knowledge.tokens.js';

/** Registers the payload contract of every knowledge event before the dispatcher starts (ADR-0021): an event without one is refused by the outbox mapper. */
@Injectable()
class KnowledgeEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(knowledgeEventSchemas)) this.schemas.register(type, schema);
  }
}

/** The articles store (ADR-0170 §1): a module of its own, like the other stores, so products reads its topic references and its suggestions setting without a cycle. */
@Module({
  imports: [MongoModule, EventingModule, SharedModule, ConfigModule.forFeature(attachmentStoreConfig), ConfigModule.forFeature(articleVideoStoreConfig)],
  providers: [
    { provide: ARTICLE_MODEL, useFactory: (models: TenantModels) => models.model<ArticleDoc>('Article', ArticleSchema), inject: [TENANT_MODELS] },
    { provide: ARTICLE_VERSION_MODEL, useFactory: (models: TenantModels) => models.model<ArticleVersionDoc>('ArticleVersion', ArticleVersionSchema), inject: [TENANT_MODELS] },
    { provide: ARTICLE_EDITOR_MODEL, useFactory: (models: TenantModels) => models.model<ArticleEditorDoc>('ArticleEditor', ArticleEditorSchema), inject: [TENANT_MODELS] },
    {
      provide: ARTICLE_REPOSITORY,
      useFactory: (model: Model<ArticleDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoArticleRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [ARTICLE_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    {
      provide: ARTICLE_VERSION_REPOSITORY,
      useFactory: (model: Model<ArticleVersionDoc>, tenants: TenantContext) => new MongoArticleVersionRepository(new TenantScopedCollection(model, tenants)),
      inject: [ARTICLE_VERSION_MODEL, TENANT_CONTEXT],
    },
    {
      provide: ARTICLE_EDITING_STORE,
      useFactory: (model: Model<ArticleEditorDoc>, tenants: TenantContext) => new MongoArticleEditingStore(new TenantScopedCollection(model, tenants)),
      inject: [ARTICLE_EDITOR_MODEL, TENANT_CONTEXT],
    },
    { provide: ARTICLE_IMAGE_MODEL, useFactory: (models: TenantModels) => models.model<ArticleImageDoc>('ArticleImage', ArticleImageSchema), inject: [TENANT_MODELS] },
    {
      provide: ARTICLE_IMAGE_REPOSITORY,
      useFactory: (model: Model<ArticleImageDoc>, tenants: TenantContext) => new MongoArticleImageRepository(new TenantScopedCollection(model, tenants)),
      inject: [ARTICLE_IMAGE_MODEL, TENANT_CONTEXT],
    },
    // ADR-0170 §1: a store of its own, in the same place (`ATTACHMENT_STORE`) as the attachments, the logos and the avatars.
    { provide: ARTICLE_IMAGE_STORE, useFactory: (config: ConfigType<typeof attachmentStoreConfig>, models: TenantModels) => articleImageStoreOf(config, models), inject: [attachmentStoreConfig.KEY, TENANT_MODELS] },
    { provide: ARTICLE_VIDEO_MODEL, useFactory: (models: TenantModels) => models.model<ArticleVideoDoc>('ArticleVideo', ArticleVideoSchema), inject: [TENANT_MODELS] },
    {
      provide: ARTICLE_VIDEO_REPOSITORY,
      useFactory: (model: Model<ArticleVideoDoc>, tenants: TenantContext) => new MongoArticleVideoRepository(new TenantScopedCollection(model, tenants)),
      inject: [ARTICLE_VIDEO_MODEL, TENANT_CONTEXT],
    },
    // ADR-0179 §7: the subtitles being written for a video live in its row.
    {
      provide: CAPTION_GENERATION_REPOSITORY,
      useFactory: (model: Model<ArticleVideoDoc>, tenants: TenantContext) => new MongoCaptionGenerationRepository(new TenantScopedCollection(model, tenants)),
      inject: [ARTICLE_VIDEO_MODEL, TENANT_CONTEXT],
    },
    { provide: ARTICLE_CAPTIONS_MODEL, useFactory: (models: TenantModels) => models.model<ArticleCaptionsDoc>('ArticleCaptions', ArticleCaptionsSchema), inject: [TENANT_MODELS] },
    {
      provide: ARTICLE_CAPTIONS_REPOSITORY,
      useFactory: (model: Model<ArticleCaptionsDoc>, tenants: TenantContext) => new MongoArticleCaptionsRepository(new TenantScopedCollection(model, tenants)),
      inject: [ARTICLE_CAPTIONS_MODEL, TENANT_CONTEXT],
    },
    // ADR-0170 §1: configured apart from the attachments (`ARTICLE_VIDEO_STORE`), and nowhere until it is.
    { provide: ARTICLE_VIDEO_STORE, useFactory: (config: ConfigType<typeof articleVideoStoreConfig>, clock: Clock) => articleVideoStoreOf(config, clock), inject: [articleVideoStoreConfig.KEY, CLOCK] },
    // ADR-0115 §2: what products asks of the articles when a topic is deleted (how many name it, and their cleanup).
    { provide: TOPIC_ARTICLE_REFERENCES, useFactory: (articles: ArticleRepository) => new ArticleTopicReferences(articles), inject: [ARTICLE_REPOSITORY] },
    { provide: KNOWLEDGE_SETTINGS_MODEL, useFactory: (models: TenantModels) => models.model<KnowledgeSettingsDoc>('KnowledgeSettings', KnowledgeSettingsSchema), inject: [TENANT_MODELS] },
    {
      provide: KNOWLEDGE_SETTINGS_REPOSITORY,
      useFactory: (model: Model<KnowledgeSettingsDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoKnowledgeSettingsRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [KNOWLEDGE_SETTINGS_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    // ADR-0176 §1: the portals of the academy, of a product or of a group.
    { provide: ACADEMY_PORTAL_MODEL, useFactory: (models: TenantModels) => models.model<AcademyPortalDoc>('AcademyPortal', AcademyPortalSchema), inject: [TENANT_MODELS] },
    {
      provide: ACADEMY_PORTAL_REPOSITORY,
      useFactory: (model: Model<AcademyPortalDoc>, writer: AggregateWriter, tenants: TenantContext): AcademyPortalRepository => new MongoAcademyPortalRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [ACADEMY_PORTAL_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    // What the contacts context asks of this one to let a customer enter one (ADR-0176 §4).
    { provide: CUSTOMER_PORTALS, useFactory: (portals: AcademyPortalRepository) => new AcademyCustomerPortals(portals), inject: [ACADEMY_PORTAL_REPOSITORY] },
    { provide: ARTICLE_READING_MODEL, useFactory: (models: TenantModels) => models.model<ArticleReadingDoc>('ArticleReading', ArticleReadingSchema), inject: [TENANT_MODELS] },
    {
      provide: ARTICLE_READING_STORE,
      useFactory: (model: Model<ArticleReadingDoc>, tenants: TenantContext): ArticleReadingStore => new MongoArticleReadingStore(new TenantScopedCollection(model, tenants)),
      inject: [ARTICLE_READING_MODEL, TENANT_CONTEXT],
    },
    { provide: ARTICLE_SHOWING_MODEL, useFactory: (models: TenantModels) => models.model<ArticleShowingDoc>('ArticleShowing', ArticleShowingSchema), inject: [TENANT_MODELS] },
    {
      provide: ARTICLE_SHOWING_STORE,
      useFactory: (model: Model<ArticleShowingDoc>, tenants: TenantContext): ArticleShowingStore => new MongoArticleShowingStore(new TenantScopedCollection(model, tenants)),
      inject: [ARTICLE_SHOWING_MODEL, TENANT_CONTEXT],
    },
    // ADR-0170 §5: the courses of a product, and what each person completed in its academy.
    { provide: COURSE_MODEL, useFactory: (models: TenantModels) => models.model<CourseDoc>('Course', CourseSchema), inject: [TENANT_MODELS] },
    {
      provide: COURSE_REPOSITORY,
      useFactory: (model: Model<CourseDoc>, writer: AggregateWriter, tenants: TenantContext): CourseRepository => new MongoCourseRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [COURSE_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    // ADR-0177 §3: the paths that put courses in order.
    { provide: LEARNING_PATH_MODEL, useFactory: (models: TenantModels) => models.model<LearningPathDoc>('LearningPath', LearningPathSchema), inject: [TENANT_MODELS] },
    {
      provide: LEARNING_PATH_REPOSITORY,
      useFactory: (model: Model<LearningPathDoc>, writer: AggregateWriter, tenants: TenantContext): LearningPathRepository => new MongoLearningPathRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [LEARNING_PATH_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    { provide: LEARNING_PROGRESS_MODEL, useFactory: (models: TenantModels) => models.model<LearningProgressDoc>('LearningProgress', LearningProgressSchema), inject: [TENANT_MODELS] },
    {
      provide: LEARNING_PROGRESS_STORE,
      useFactory: (model: Model<LearningProgressDoc>, tenants: TenantContext): LearningProgressStore => new MongoLearningProgressStore(new TenantScopedCollection(model, tenants)),
      inject: [LEARNING_PROGRESS_MODEL, TENANT_CONTEXT],
    },
    // ADR-0170 §6: the exams of its articles and courses, and how each time somebody took one went.
    { provide: EXAM_MODEL, useFactory: (models: TenantModels) => models.model<ExamDoc>('Exam', ExamSchema), inject: [TENANT_MODELS] },
    {
      provide: EXAM_REPOSITORY,
      useFactory: (model: Model<ExamDoc>, writer: AggregateWriter, tenants: TenantContext): ExamRepository => new MongoExamRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [EXAM_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    { provide: EXAM_ATTEMPT_MODEL, useFactory: (models: TenantModels) => models.model<ExamAttemptDoc>('ExamAttempt', ExamAttemptSchema), inject: [TENANT_MODELS] },
    {
      provide: EXAM_ATTEMPT_STORE,
      useFactory: (model: Model<ExamAttemptDoc>, tenants: TenantContext): ExamAttemptStore => new MongoExamAttemptStore(new TenantScopedCollection(model, tenants)),
      inject: [EXAM_ATTEMPT_MODEL, TENANT_CONTEXT],
    },
    // ADR-0170 §7: the certificates its customers were issued.
    { provide: CERTIFICATE_MODEL, useFactory: (models: TenantModels) => models.model<CertificateDoc>('Certificate', CertificateSchema), inject: [TENANT_MODELS] },
    {
      provide: CERTIFICATE_REPOSITORY,
      useFactory: (model: Model<CertificateDoc>, writer: AggregateWriter, tenants: TenantContext): CertificateRepository => new MongoCertificateRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [CERTIFICATE_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    // ADR-0170 §4: what the customer's form says of the suggestions of its product.
    { provide: ARTICLE_SUGGESTION_SWITCH, useFactory: (settings: KnowledgeSettingsRepository) => new KnowledgeArticleSuggestionSwitch(settings), inject: [KNOWLEDGE_SETTINGS_REPOSITORY] },
    KnowledgeEventRegistration,
  ],
  exports: [
    ARTICLE_MODEL,
    ARTICLE_VERSION_MODEL,
    ARTICLE_EDITOR_MODEL,
    ARTICLE_IMAGE_MODEL,
    ARTICLE_REPOSITORY,
    ARTICLE_VERSION_REPOSITORY,
    ARTICLE_EDITING_STORE,
    ARTICLE_IMAGE_REPOSITORY,
    ARTICLE_IMAGE_STORE,
    ARTICLE_CAPTIONS_MODEL,
    ARTICLE_CAPTIONS_REPOSITORY,
    ARTICLE_VIDEO_MODEL,
    ARTICLE_VIDEO_REPOSITORY,
    ARTICLE_VIDEO_STORE,
    CAPTION_GENERATION_REPOSITORY,
    ARTICLE_READING_MODEL,
    ARTICLE_READING_STORE,
    ARTICLE_SHOWING_MODEL,
    ARTICLE_SHOWING_STORE,
    TOPIC_ARTICLE_REFERENCES,
    KNOWLEDGE_SETTINGS_MODEL,
    KNOWLEDGE_SETTINGS_REPOSITORY,
    ACADEMY_PORTAL_MODEL,
    ACADEMY_PORTAL_REPOSITORY,
    CUSTOMER_PORTALS,
    COURSE_MODEL,
    COURSE_REPOSITORY,
    LEARNING_PATH_MODEL,
    LEARNING_PATH_REPOSITORY,
    LEARNING_PROGRESS_MODEL,
    LEARNING_PROGRESS_STORE,
    EXAM_MODEL,
    EXAM_REPOSITORY,
    EXAM_ATTEMPT_MODEL,
    EXAM_ATTEMPT_STORE,
    CERTIFICATE_MODEL,
    CERTIFICATE_REPOSITORY,
    ARTICLE_SUGGESTION_SWITCH,
  ],
})
export class KnowledgeStoreModule {}
