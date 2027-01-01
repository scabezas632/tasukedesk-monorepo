import { Inject, Injectable, Module } from '@nestjs/common';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import type { OnModuleInit } from '@nestjs/common';
import { escalationsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { internalTextSourceRegistration, PersonalDataHoldersModule, personalDataHolderRegistration } from '../privacy/personal-data-holders.module.js';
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
import { EscalationPolicy } from './application/escalation.policy.js';
import type { EscalationRepository } from './domain/escalation.repository.js';
import { ESCALATION_MODEL, ESCALATION_READ_ACCESS, ESCALATION_REPOSITORY, ESCALATION_TICKET_READER } from './escalations.tokens.js';
import { ReadableEscalationsOfTicket } from './infrastructure/readable-escalations.js';
import { EscalationSchema } from './infrastructure/persistence/escalation.schema.js';
import { EscalationsInternalTexts } from './infrastructure/persistence/escalations-internal-texts.js';
import { EscalationsPersonalDataHolder } from './infrastructure/persistence/escalations-personal-data-holder.js';
import type { EscalationDoc } from './infrastructure/persistence/escalation.schema.js';
import { MongoEscalationRepository } from './infrastructure/persistence/mongo-escalation.repository.js';
import { MongoEscalationTicketReader } from './infrastructure/persistence/mongo-escalation-ticket.reader.js';
import { EscalationProductUsageReader } from './infrastructure/persistence/escalation-product-usage.reader.js';
import { MongoReportEscalationsReader } from './infrastructure/persistence/mongo-report-escalations.reader.js';
import { MongoSupportEscalationsReader } from './infrastructure/persistence/mongo-support-escalations.reader.js';
import { REPORT_ESCALATIONS_READER, SUPPORT_ESCALATIONS_READER } from '../analytics/analytics.tokens.js';
import { PRODUCT_ESCALATION_USAGE_READER } from '../products/products.tokens.js';

/** Registers the payload contract of every escalations event before the dispatcher starts (ADR-0021): an event without one is refused by the outbox mapper. */
@Injectable()
class EscalationEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(escalationsEventSchemas)) this.schemas.register(type, schema);
  }
}

/**
 * The escalations store and what ticketing asks of it (golden rule 6, ADR-0053 §4, ADR-0055 §6). A module of its own, like `TicketStoreModule`, so that
 * `TicketingModule` imports it while `EscalationsModule` imports `TicketingModule` (for the ticket's side of an escalation) without a cycle.
 */
@Module({
  imports: [MongoModule, EventingModule, PersonalDataHoldersModule],
  providers: [
    // ADR-0191 §4: who erases a person from the escalations.
    personalDataHolderRegistration('escalations', (model: Model<EscalationDoc>, tenants: TenantContext) => new EscalationsPersonalDataHolder(new TenantScopedCollection(model, tenants)), [ESCALATION_MODEL, TENANT_CONTEXT]),
    // ADR-0191 §3: what was written in the escalations of a person's tickets, for the officer only.
    internalTextSourceRegistration('escalations', (escalations: EscalationRepository) => new EscalationsInternalTexts(escalations), [ESCALATION_REPOSITORY]),
    { provide: ESCALATION_MODEL, useFactory: (models: TenantModels) => models.model<EscalationDoc>('Escalation', EscalationSchema), inject: [TENANT_MODELS] },
    {
      provide: ESCALATION_REPOSITORY,
      useFactory: (model: Model<EscalationDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoEscalationRepository(new TenantScopedCollection(model, tenants), writer, new NestAppLogger(MongoEscalationRepository.name)),
      inject: [ESCALATION_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    {
      provide: ESCALATION_TICKET_READER,
      useFactory: (model: Model<EscalationDoc>, tenants: TenantContext) => new MongoEscalationTicketReader(new TenantScopedCollection(model, tenants)),
      inject: [ESCALATION_MODEL, TENANT_CONTEXT],
    },
    {
      provide: ESCALATION_READ_ACCESS,
      useFactory: (escalations: EscalationRepository) => new ReadableEscalationsOfTicket(escalations, new EscalationPolicy()),
      inject: [ESCALATION_REPOSITORY],
    },
    // Implements the products port `ProductEscalationUsageReader`: a product an escalation relates is not deleted (ADR-0115 §3).
    {
      provide: PRODUCT_ESCALATION_USAGE_READER,
      useFactory: (model: Model<EscalationDoc>, tenants: TenantContext) => new EscalationProductUsageReader(new TenantScopedCollection(model, tenants)),
      inject: [ESCALATION_MODEL, TENANT_CONTEXT],
    },
    // Implements the analytics port `SupportEscalationsReader`: the resolved escalations of a day and the first one of a ticket (ADR-0164).
    {
      provide: SUPPORT_ESCALATIONS_READER,
      useFactory: (model: Model<EscalationDoc>, tenants: TenantContext) => new MongoSupportEscalationsReader(new TenantScopedCollection(model, tenants)),
      inject: [ESCALATION_MODEL, TENANT_CONTEXT],
    },
    // Implements the analytics port `ReportEscalationsReader`: what the report dashboards read of the escalations (ADR-0192 §5).
    {
      provide: REPORT_ESCALATIONS_READER,
      useFactory: (model: Model<EscalationDoc>, tenants: TenantContext) => new MongoReportEscalationsReader(new TenantScopedCollection(model, tenants)),
      inject: [ESCALATION_MODEL, TENANT_CONTEXT],
    },
    EscalationEventRegistration,
  ],
  exports: [ESCALATION_MODEL, ESCALATION_REPOSITORY, ESCALATION_TICKET_READER, ESCALATION_READ_ACCESS, PRODUCT_ESCALATION_USAGE_READER, REPORT_ESCALATIONS_READER, SUPPORT_ESCALATIONS_READER],
})
export class EscalationStoreModule {}
