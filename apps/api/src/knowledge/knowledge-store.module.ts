import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { knowledgeEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { TOPIC_ARTICLE_REFERENCES } from '../products/products.tokens.js';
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
import type { ArticleRepository } from './domain/article.repository.js';
import { ArticleTopicReferences } from './infrastructure/article-topic-references.js';
import { ArticleEditorSchema, ArticleSchema, ArticleVersionSchema } from './infrastructure/persistence/article.schema.js';
import type { ArticleDoc, ArticleEditorDoc, ArticleVersionDoc } from './infrastructure/persistence/article.schema.js';
import { MongoArticleEditingStore } from './infrastructure/persistence/mongo-article-editing.store.js';
import { MongoArticleRepository, MongoArticleVersionRepository } from './infrastructure/persistence/mongo-article.repository.js';
import { ARTICLE_EDITING_STORE, ARTICLE_EDITOR_MODEL, ARTICLE_MODEL, ARTICLE_REPOSITORY, ARTICLE_VERSION_MODEL, ARTICLE_VERSION_REPOSITORY } from './knowledge.tokens.js';

/** Registers the payload contract of every knowledge event before the dispatcher starts (ADR-0021): an event without one is refused by the outbox mapper. */
@Injectable()
class KnowledgeEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(knowledgeEventSchemas)) this.schemas.register(type, schema);
  }
}

/** The articles store (ADR-0170 §1): a module of its own, like the other stores, so products reads its topic references without a cycle. */
@Module({
  imports: [MongoModule, EventingModule],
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
    // ADR-0115 §2: what products asks of the articles when a topic is deleted (how many name it, and their cleanup).
    { provide: TOPIC_ARTICLE_REFERENCES, useFactory: (articles: ArticleRepository) => new ArticleTopicReferences(articles), inject: [ARTICLE_REPOSITORY] },
    KnowledgeEventRegistration,
  ],
  exports: [ARTICLE_MODEL, ARTICLE_VERSION_MODEL, ARTICLE_EDITOR_MODEL, ARTICLE_REPOSITORY, ARTICLE_VERSION_REPOSITORY, ARTICLE_EDITING_STORE, TOPIC_ARTICLE_REFERENCES],
})
export class KnowledgeStoreModule {}
