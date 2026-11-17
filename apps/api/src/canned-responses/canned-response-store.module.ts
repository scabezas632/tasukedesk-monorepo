import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { cannedResponsesEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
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
import { CANNED_RESPONSE_ATTACHMENT_MODEL, CANNED_RESPONSE_ATTACHMENT_REPOSITORY, CANNED_RESPONSE_MODEL, CANNED_RESPONSE_REPOSITORY } from './canned-responses.tokens.js';
import { CannedResponseAttachmentSchema } from './infrastructure/persistence/canned-response-attachment.schema.js';
import type { CannedResponseAttachmentDoc } from './infrastructure/persistence/canned-response-attachment.schema.js';
import { MongoCannedResponseAttachmentRepository } from './infrastructure/persistence/mongo-canned-response-attachment.repository.js';
import { AUTOMATION_QUICK_REPLY_DIRECTORY } from '../automations/automations.tokens.js';
import type { CannedResponseRepository } from './domain/canned-response.repository.js';
import { TOPIC_CANNED_RESPONSE_REFERENCES } from '../products/products.tokens.js';
import { CannedResponsesAutomationQuickReplyDirectory } from './infrastructure/automation-quick-reply.directory.js';
import { CannedResponseTopicReferences } from './infrastructure/canned-response-topic-references.js';
import { CannedResponseSchema } from './infrastructure/persistence/canned-response.schema.js';
import type { CannedResponseDoc } from './infrastructure/persistence/canned-response.schema.js';
import { MongoCannedResponseRepository } from './infrastructure/persistence/mongo-canned-response.repository.js';

/** Registers the payload contract of every canned-responses event before the dispatcher starts (ADR-0021): an event without one is refused by the outbox mapper. */
@Injectable()
class CannedResponseEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(cannedResponsesEventSchemas)) this.schemas.register(type, schema);
  }
}

/** The quick replies store (ADR-0080): a module of its own, like the other stores, so a later reader (the composer's picker) imports it without a cycle. */
@Module({
  imports: [MongoModule, EventingModule],
  providers: [
    { provide: CANNED_RESPONSE_MODEL, useFactory: (models: TenantModels) => models.model<CannedResponseDoc>('CannedResponse', CannedResponseSchema), inject: [TENANT_MODELS] },
    {
      provide: CANNED_RESPONSE_REPOSITORY,
      useFactory: (model: Model<CannedResponseDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoCannedResponseRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [CANNED_RESPONSE_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    // ADR-0080 §7: the rows of the replies' own files; their bytes are in the attachment store.
    {
      provide: CANNED_RESPONSE_ATTACHMENT_MODEL,
      useFactory: (models: TenantModels) => models.model<CannedResponseAttachmentDoc>('CannedResponseAttachment', CannedResponseAttachmentSchema),
      inject: [TENANT_MODELS],
    },
    {
      provide: CANNED_RESPONSE_ATTACHMENT_REPOSITORY,
      useFactory: (model: Model<CannedResponseAttachmentDoc>, tenants: TenantContext) => new MongoCannedResponseAttachmentRepository(new TenantScopedCollection(model, tenants)),
      inject: [CANNED_RESPONSE_ATTACHMENT_MODEL, TENANT_CONTEXT],
    },
    // ADR-0085 §3: what the automation rules ask of quick replies (an active product reply for a note).
    { provide: AUTOMATION_QUICK_REPLY_DIRECTORY, useFactory: (replies: CannedResponseRepository) => new CannedResponsesAutomationQuickReplyDirectory(replies), inject: [CANNED_RESPONSE_REPOSITORY] },
    // ADR-0114 §2: what products asks of quick replies when a topic is deleted (the replies that name it, and their cleanup).
    {
      provide: TOPIC_CANNED_RESPONSE_REFERENCES,
      useFactory: (model: Model<CannedResponseDoc>, tenants: TenantContext, replies: CannedResponseRepository) => new CannedResponseTopicReferences(new TenantScopedCollection(model, tenants), replies),
      inject: [CANNED_RESPONSE_MODEL, TENANT_CONTEXT, CANNED_RESPONSE_REPOSITORY],
    },
    CannedResponseEventRegistration,
  ],
  exports: [CANNED_RESPONSE_MODEL, CANNED_RESPONSE_ATTACHMENT_MODEL, CANNED_RESPONSE_REPOSITORY, CANNED_RESPONSE_ATTACHMENT_REPOSITORY, AUTOMATION_QUICK_REPLY_DIRECTORY, TOPIC_CANNED_RESPONSE_REFERENCES],
})
export class CannedResponseStoreModule {}
