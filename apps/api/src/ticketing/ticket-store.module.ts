import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ticketingEventSchemas } from '@tasuke/contracts';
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
import type { TicketSplitsReader } from './application/ports/ticket-splits.reader.js';
import type { TicketRepository } from './domain/ticket.repository.js';
import { MongoBulletinTickets } from './infrastructure/persistence/mongo-bulletin-tickets.js';
import { MongoReportTicketsReader } from './infrastructure/persistence/mongo-report-tickets.reader.js';
import { MongoResolutionTicketsReader } from './infrastructure/persistence/mongo-resolution-tickets.reader.js';
import { MongoSupportTicketCountsReader } from './infrastructure/persistence/mongo-support-ticket-counts.reader.js';
import { MongoTicketRepository } from './infrastructure/persistence/mongo-ticket.repository.js';
import { EXPIRED_TICKETS, PERSON_TICKETS, TICKET_CORRECTOR, TICKET_FREEZER } from '../privacy/privacy.tokens.js';
import { EmailConversationSchema } from './infrastructure/persistence/email-conversation.schema.js';
import type { EmailConversationDoc } from './infrastructure/persistence/email-conversation.schema.js';
import { MongoExpiredTickets } from './infrastructure/persistence/mongo-expired-tickets.js';
import { MongoTicketCorrector } from './infrastructure/persistence/mongo-ticket-corrector.js';
import { MongoTicketFreezer } from './infrastructure/persistence/mongo-ticket-freezer.js';
import { MongoPersonTickets } from './infrastructure/persistence/mongo-person-tickets.js';
import { TicketDependencySchema } from './infrastructure/persistence/ticket-dependency.schema.js';
import type { TicketDependencyDoc } from './infrastructure/persistence/ticket-dependency.schema.js';
import { REPORT_TICKETS_READER, RESOLUTION_TICKETS_READER, SUPPORT_TICKET_COUNTS_READER } from '../analytics/analytics.tokens.js';
import { BULLETIN_TICKETS } from '../bulletins/bulletins.tokens.js';
import { TicketSchema } from './infrastructure/persistence/ticket.schema.js';
import type { TicketDoc } from './infrastructure/persistence/ticket.schema.js';
import { TicketContactPresenceReader } from './infrastructure/ticket-contact-presence.reader.js';
import { TicketTeamOwnershipReader } from './infrastructure/ticket-team-ownership.reader.js';
import { TicketTopicUsageReader } from './infrastructure/ticket-topic-usage.reader.js';
import { TicketProductUsageReader } from './infrastructure/ticket-product-usage.reader.js';
import { CUSTOM_FIELD_UNIFICATION_TICKETS, PRODUCT_TICKET_USAGE_READER } from '../products/products.tokens.js';
import { MongoCustomFieldUnificationTickets } from './infrastructure/persistence/mongo-custom-field-unification-tickets.js';
import { CustomFieldMergeSchema } from './infrastructure/persistence/custom-field-merge.schema.js';
import type { CustomFieldMergeDoc } from './infrastructure/persistence/custom-field-merge.schema.js';
import { AttachmentSchema } from './infrastructure/persistence/attachment.schema.js';
import type { AttachmentDoc } from './infrastructure/persistence/attachment.schema.js';
import { MessageSchema } from './infrastructure/persistence/message.schema.js';
import type { MessageDoc } from './infrastructure/persistence/message.schema.js';
import { UnsentReplySignatureFilesReader } from './infrastructure/unsent-reply-signature-files.reader.js';
import { TICKET_CONTACT_PRESENCE_READER, TICKET_MODEL, TICKET_REPOSITORY, TICKET_SIGNATURE_FILES_IN_USE_READER, TICKET_TEAM_OWNERSHIP_READER, TICKET_TOPIC_USAGE_READER } from './ticketing.tokens.js';

/**
 * Registers the payload contract of every ticketing event before the dispatcher starts (ADR-0021). Here, and not in the module that
 * serves the HTTP API, because this one is always loaded and its repository is what writes `ticket-opened` and `ticket-assigned`:
 * an event without a registered contract is refused by the outbox mapper.
 */
/** ADR-0120 §5 «Unificar»: the product fields unified into organization fields, which the ticket repository maps on save. */
const attachmentsOf = (models: TenantModels): Model<AttachmentDoc> => models.model<AttachmentDoc>('Attachment', AttachmentSchema);
const conversationsOf = (models: TenantModels): Model<EmailConversationDoc> => models.model<EmailConversationDoc>('EmailConversation', EmailConversationSchema);
const mergesOf = (models: TenantModels): Model<CustomFieldMergeDoc> => models.model<CustomFieldMergeDoc>('CustomFieldMerge', CustomFieldMergeSchema);

@Injectable()
class TicketingEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) this.schemas.register(type, schema);
  }
}

/**
 * The tickets store of the ticketing context and what other contexts may ask of it. It is a module of its own so that the
 * products context can import it without importing `TicketingModule` (which imports products, for the product's intake, topics,
 * statuses and teams): the two contexts depend on each other through ports, and their modules must not form a cycle. The same
 * shape as `AgentStoreModule`. `ProductsModule` binds its `TeamTicketOwnershipReader` to the reader exported here (ADR-0025).
 */
@Module({
  imports: [MongoModule, EventingModule],
  providers: [
    { provide: TICKET_MODEL, useFactory: (models: TenantModels) => models.model<TicketDoc>('Ticket', TicketSchema), inject: [TENANT_MODELS] },
    {
      provide: TICKET_REPOSITORY,
      // Also TICKET_SPLITS_READER (`useExisting` in TicketingModule, ADR-0095 section 10): the return type makes any store bound here read the splits too.
      // ADR-0120 §5: with the merges of the unified fields, so a stale save stores a unified field's value as the organization field's.
      // ADR-0104 §6: with the messages, which take the product of their ticket when it is classified out of triage.
      useFactory: (model: Model<TicketDoc>, writer: AggregateWriter, tenants: TenantContext, models: TenantModels): TicketRepository & TicketSplitsReader =>
        new MongoTicketRepository(
          new TenantScopedCollection(model, tenants),
          writer,
          new TenantScopedCollection(mergesOf(models), tenants),
          new TenantScopedCollection(models.model<MessageDoc>('Message', MessageSchema), tenants),
        ),
      inject: [TICKET_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT, TENANT_MODELS],
    },
    // Implements the products context's `TeamTicketOwnershipReader`: a help desk that owns tickets cannot change level.
    {
      provide: TICKET_TEAM_OWNERSHIP_READER,
      useFactory: (model: Model<TicketDoc>, tenants: TenantContext) => new TicketTeamOwnershipReader(new TenantScopedCollection(model, tenants)),
      inject: [TICKET_MODEL, TENANT_CONTEXT],
    },
    // Implements the products context's `TopicTicketUsageReader`: a topic some ticket has is not deleted (ADR-0115).
    {
      provide: TICKET_TOPIC_USAGE_READER,
      useFactory: (model: Model<TicketDoc>, tenants: TenantContext) => new TicketTopicUsageReader(new TenantScopedCollection(model, tenants)),
      inject: [TICKET_MODEL, TENANT_CONTEXT],
    },
    // Implements the products context's `ProductTicketUsageReader`: a product some ticket has is not deleted (ADR-0115 §3).
    {
      provide: PRODUCT_TICKET_USAGE_READER,
      useFactory: (model: Model<TicketDoc>, tenants: TenantContext) => new TicketProductUsageReader(new TenantScopedCollection(model, tenants)),
      inject: [TICKET_MODEL, TENANT_CONTEXT],
    },
    // Implements the products context's `CustomFieldUnificationTickets`: a unification rewrites a field id in the tickets, never reading a value (ADR-0120 §5, §9).
    {
      provide: CUSTOM_FIELD_UNIFICATION_TICKETS,
      useFactory: (model: Model<TicketDoc>, tenants: TenantContext, models: TenantModels) =>
        new MongoCustomFieldUnificationTickets(new TenantScopedCollection(model, tenants), new TenantScopedCollection(mergesOf(models), tenants), new TenantScopedCollection(attachmentsOf(models), tenants)),
      inject: [TICKET_MODEL, TENANT_CONTEXT, TENANT_MODELS],
    },
    // Implements the contacts context's `ContactTicketPresenceReader`: a product knows a contact that has a ticket in it (ADR-0032).
    {
      provide: TICKET_CONTACT_PRESENCE_READER,
      useFactory: (model: Model<TicketDoc>, tenants: TenantContext) => new TicketContactPresenceReader(new TenantScopedCollection(model, tenants)),
      inject: [TICKET_MODEL, TENANT_CONTEXT],
    },
    // Implements the products context's `SignatureFilesInUseReader`: a signature file an unsent reply shows is not purged yet (decision D3).
    {
      provide: TICKET_SIGNATURE_FILES_IN_USE_READER,
      useFactory: (models: TenantModels, tenants: TenantContext) => new UnsentReplySignatureFilesReader(new TenantScopedCollection(models.model<MessageDoc>('Message', MessageSchema), tenants)),
      inject: [TENANT_MODELS, TENANT_CONTEXT],
    },
    // Implements the analytics port `SupportTicketCountsReader`: the created tickets of a day and the imported ones open at an instant (ADR-0164).
    {
      provide: SUPPORT_TICKET_COUNTS_READER,
      useFactory: (model: Model<TicketDoc>, tenants: TenantContext) => new MongoSupportTicketCountsReader(new TenantScopedCollection(model, tenants)),
      inject: [TICKET_MODEL, TENANT_CONTEXT],
    },
    // Implements the analytics port `ResolutionTicketsReader`: what the resolved tickets of a day say now (ADR-0165).
    {
      provide: RESOLUTION_TICKETS_READER,
      useFactory: (model: Model<TicketDoc>, tenants: TenantContext) => new MongoResolutionTicketsReader(new TenantScopedCollection(model, tenants)),
      inject: [TICKET_MODEL, TENANT_CONTEXT],
    },
    // Implements the analytics port `ReportTicketsReader`: what the report dashboards read of the tickets (ADR-0192 §5).
    {
      provide: REPORT_TICKETS_READER,
      useFactory: (model: Model<TicketDoc>, tenants: TenantContext) => new MongoReportTicketsReader(new TenantScopedCollection(model, tenants)),
      inject: [TICKET_MODEL, TENANT_CONTEXT],
    },
    // Implements the bulletins port `BulletinTickets`: how many tickets are linked to each bulletin (ADR-0173 §5), never which.
    {
      provide: BULLETIN_TICKETS,
      useFactory: (model: Model<TicketDoc>, tenants: TenantContext) => new MongoBulletinTickets(new TenantScopedCollection(model, tenants)),
      inject: [TICKET_MODEL, TENANT_CONTEXT],
    },
    // Implements the privacy port `PersonTickets`: the tickets of somebody who asked to erase their data (ADR-0191 §4).
    {
      provide: PERSON_TICKETS,
      useFactory: (model: Model<TicketDoc>, tenants: TenantContext, models: TenantModels) =>
        new MongoPersonTickets({
          tickets: new TenantScopedCollection(model, tenants),
          messages: new TenantScopedCollection(models.model<MessageDoc>('Message', MessageSchema), tenants),
          attachments: new TenantScopedCollection(attachmentsOf(models), tenants),
          conversations: new TenantScopedCollection(conversationsOf(models), tenants),
          dependencies: new TenantScopedCollection(models.model<TicketDependencyDoc>('TicketDependency', TicketDependencySchema), tenants),
        }),
      inject: [TICKET_MODEL, TENANT_CONTEXT, TENANT_MODELS],
    },
    // Implements the privacy port `TicketFreezer`: the mark of each ticket of a frozen person (ADR-0191 §5).
    { provide: TICKET_FREEZER, useFactory: (model: Model<TicketDoc>, tenants: TenantContext) => new MongoTicketFreezer(new TenantScopedCollection(model, tenants)), inject: [TICKET_MODEL, TENANT_CONTEXT] },
    // Implements the privacy port `TicketCorrector`: the copy of a name and an address in each ticket (ADR-0191 §5).
    {
      provide: TICKET_CORRECTOR,
      useFactory: (model: Model<TicketDoc>, tenants: TenantContext, models: TenantModels) => new MongoTicketCorrector(new TenantScopedCollection(model, tenants), new TenantScopedCollection(conversationsOf(models), tenants)),
      inject: [TICKET_MODEL, TENANT_CONTEXT, TENANT_MODELS],
    },
    // Implements the privacy port `ExpiredTickets`: the tickets whose period is over (ADR-0191 §6).
    { provide: EXPIRED_TICKETS, useFactory: (model: Model<TicketDoc>, tenants: TenantContext) => new MongoExpiredTickets(new TenantScopedCollection(model, tenants)), inject: [TICKET_MODEL, TENANT_CONTEXT] },
    TicketingEventRegistration,
  ],
  exports: [BULLETIN_TICKETS, EXPIRED_TICKETS, PERSON_TICKETS, REPORT_TICKETS_READER, RESOLUTION_TICKETS_READER, SUPPORT_TICKET_COUNTS_READER, TICKET_CORRECTOR, TICKET_FREEZER, TICKET_MODEL, TICKET_REPOSITORY, TICKET_TEAM_OWNERSHIP_READER, TICKET_TOPIC_USAGE_READER, PRODUCT_TICKET_USAGE_READER, CUSTOM_FIELD_UNIFICATION_TICKETS, TICKET_CONTACT_PRESENCE_READER, TICKET_SIGNATURE_FILES_IN_USE_READER],
})
export class TicketStoreModule {}
