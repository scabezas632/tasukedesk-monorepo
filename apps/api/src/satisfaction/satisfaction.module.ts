import { Inject, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import type { Model } from 'mongoose';
import { satisfactionEventSchemas } from '@tasuke/contracts';
import { ProductsModule } from '../products/products.module.js';
import { TICKET_REPLY_SETTINGS_DIRECTORY } from '../products/products.tokens.js';
import type { EventRecorder } from '../shared/application/event-recorder.js';
import type { Scheduler } from '../shared/application/scheduler.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { EVENT_HANDLER_REGISTRY, EVENT_RECORDER, EVENT_SCHEMA_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import type { EventSchemaRegistry } from '../shared/infrastructure/persistence/event-schema-registry.js';
import { parsePublicUrlEnv } from '../config/public-url.config.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import { AGGREGATE_WRITER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { SchedulingModule } from '../shared/infrastructure/scheduling/scheduling.module.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY, SCHEDULER } from '../shared/infrastructure/scheduling/scheduling.tokens.js';
import type { ScheduledTaskHandlerRegistry } from '../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { SharedModule } from '../shared/shared.module.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { SendSystemNotice } from '../ticketing/application/send-system-notice.js';
import type { ReplySettingsDirectory } from '../ticketing/application/ports/reply-settings.directory.js';
import type { MessageRepository } from '../ticketing/domain/message.repository.js';
import type { TicketRepository } from '../ticketing/domain/ticket.repository.js';
import { TicketStoreModule } from '../ticketing/ticket-store.module.js';
import { TicketingModule } from '../ticketing/ticketing.module.js';
import { MESSAGE_REPOSITORY, SYSTEM_NOTICE_LOG, TICKET_REPOSITORY } from '../ticketing/ticketing.tokens.js';
import type { SystemNoticeLog } from '../ticketing/application/ports/system-notice.log.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { SendSatisfactionSurvey } from './application/send-satisfaction-survey.js';
import { ConfigSatisfactionSurveyLink } from './infrastructure/config/satisfaction-survey-link.js';
import { ScheduleSatisfactionSurveyHandler } from './infrastructure/messaging/schedule-satisfaction-survey.handler.js';
import { MongoSatisfactionSurveyRepository } from './infrastructure/persistence/mongo-satisfaction-survey.repository.js';
import { SatisfactionSurveySchema } from './infrastructure/persistence/satisfaction-survey.schema.js';
import type { SatisfactionSurveyDoc } from './infrastructure/persistence/satisfaction-survey.schema.js';
import { SendSatisfactionSurveyTaskHandler } from './infrastructure/scheduling/send-survey.task-handler.js';
import { RepositoryTicketSurveyContextReader } from './infrastructure/ticketing/ticket-survey-context.reader.js';
import { SATISFACTION_SURVEY_LINK, SATISFACTION_SURVEY_MODEL, SATISFACTION_SURVEY_REPOSITORY, TICKET_SURVEY_CONTEXT_READER } from './satisfaction.tokens.js';

@Injectable()
class SatisfactionHandlerRegistration implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(EVENT_HANDLER_REGISTRY) private readonly events: EventHandlerRegistry,
    @Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry,
    @Inject(SendSatisfactionSurvey) private readonly send: SendSatisfactionSurvey,
    @Inject(SCHEDULER) private readonly scheduler: Scheduler,
    @Inject(TICKET_REPLY_SETTINGS_DIRECTORY) private readonly products: ReplySettingsDirectory,
  ) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(satisfactionEventSchemas)) this.schemas.register(type, schema);
    this.tasks.register(new SendSatisfactionSurveyTaskHandler(this.send));
    this.events.register(new ScheduleSatisfactionSurveyHandler(this.scheduler, this.products));
  }
}

@Module({
  imports: [MongoModule, EventingModule, SharedModule, SchedulingModule, ProductsModule, TicketStoreModule, TicketingModule],
  providers: [
    { provide: SATISFACTION_SURVEY_MODEL, useFactory: (models: TenantModels) => models.model<SatisfactionSurveyDoc>('SatisfactionSurvey', SatisfactionSurveySchema), inject: [TENANT_MODELS] },
    {
      provide: SATISFACTION_SURVEY_REPOSITORY,
      useFactory: (model: Model<SatisfactionSurveyDoc>, writer: AggregateWriter, tenants: TenantContext) =>
        new MongoSatisfactionSurveyRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [SATISFACTION_SURVEY_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    {
      provide: TICKET_SURVEY_CONTEXT_READER,
      useFactory: (tickets: TicketRepository, messages: MessageRepository) => new RepositoryTicketSurveyContextReader(tickets, messages),
      inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY],
    },
    {
      provide: SATISFACTION_SURVEY_LINK,
      useFactory: () => new ConfigSatisfactionSurveyLink(parsePublicUrlEnv(process.env) ?? 'http://localhost:3000'),
    },
    {
      provide: SendSatisfactionSurvey,
      useFactory: (
        tickets: RepositoryTicketSurveyContextReader,
        surveys: MongoSatisfactionSurveyRepository,
        products: ReplySettingsDirectory,
        notices: SendSystemNotice,
        noticeLog: SystemNoticeLog,
        links: ConfigSatisfactionSurveyLink,
        events: EventRecorder,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
      ) => new SendSatisfactionSurvey(tickets, surveys, products, notices, noticeLog, links, events, unitOfWork, contexts, new NestAppLogger(SendSatisfactionSurvey.name)),
      inject: [TICKET_SURVEY_CONTEXT_READER, SATISFACTION_SURVEY_REPOSITORY, TICKET_REPLY_SETTINGS_DIRECTORY, SendSystemNotice, SYSTEM_NOTICE_LOG, SATISFACTION_SURVEY_LINK, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    SatisfactionHandlerRegistration,
  ],
})
export class SatisfactionModule {}
