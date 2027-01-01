import { Inject, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import { PersonalDataHoldersModule, personalDataHolderRegistration, personDataSourceRegistration } from '../privacy/personal-data-holders.module.js';
import { ProductErasureModule, productEraserRegistration } from '../products/product-erasure.module.js';
import { SatisfactionPersonDataSource } from './infrastructure/persistence/satisfaction-person-data-source.js';
import { SatisfactionPersonalDataHolder } from './infrastructure/persistence/satisfaction-personal-data-holder.js';
import { satisfactionSurveyProductEraser } from './infrastructure/persistence/satisfaction-survey-product-eraser.js';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import type { Model } from 'mongoose';
import { satisfactionEventSchemas, satisfactionEventSchemasV2 } from '@tasuke/contracts';
import { ContactsModule } from '../contacts/contacts.module.js';
import { CONTACT_REPOSITORY } from '../contacts/contacts.tokens.js';
import type { ContactRepository } from '../contacts/domain/contact.repository.js';
import { ProductsModule } from '../products/products.module.js';
import { TICKET_PUBLIC_PAGE_APPEARANCE_DIRECTORY, TICKET_REPLY_SETTINGS_DIRECTORY } from '../products/products.tokens.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { NotifyAgents } from '../notifications/application/notify-agents.js';
import type { TicketActivityStore } from '../ticketing/application/ports/ticket-activity.store.js';
import { TICKET_ACTIVITY_STORE } from '../ticketing/ticketing.tokens.js';
import type { EventRecorder } from '../shared/application/event-recorder.js';
import type { Scheduler } from '../shared/application/scheduler.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { EVENT_HANDLER_REGISTRY, EVENT_RECORDER, EVENT_SCHEMA_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import type { EventSchemaRegistry } from '../shared/infrastructure/persistence/event-schema-registry.js';
import { apiPublicUrlConfig } from '../identity/infrastructure/config/api-public-url.config.js';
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
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import type { Clock } from '../shared/kernel/clock.js';
import { InMemoryRateLimiter } from '../shared/infrastructure/in-memory-rate-limiter.js';
import { SecretSealingModule } from '../shared/infrastructure/secrets/secret-sealing.module.js';
import { secretSealingConfig } from '../shared/infrastructure/secrets/secret-sealing.config.js';
import { EVENT_DISPATCHER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { InProcessEventDispatcher } from '../shared/infrastructure/messaging/in-process-event-dispatcher.js';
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
import type { PublicPageAppearanceDirectory } from '../ticketing/application/ports/public-page-appearance.directory.js';
import { GetSatisfactionSurveyPage } from './application/get-satisfaction-survey-page.js';
import { SubmitSatisfactionSurveyRating } from './application/submit-satisfaction-survey-rating.js';
import { ConfigSatisfactionSurveyLink } from './infrastructure/config/satisfaction-survey-link.js';
import { createSatisfactionSurveyTokenIssuer } from './infrastructure/crypto/jose-satisfaction-survey-token.js';
import type { SatisfactionSurveyTokenIssuer } from './application/ports/satisfaction-survey-token.js';
import { PublicSatisfactionSurveyController } from './infrastructure/http/public-satisfaction-survey.controller.js';
import { SatisfactionSurveyAddressGuard } from './infrastructure/http/satisfaction-survey-address.guard.js';
import { SatisfactionSurveyTokenGuard } from './infrastructure/http/satisfaction-survey-token.guard.js';
import { ScheduleSatisfactionSurveyHandler } from './infrastructure/messaging/schedule-satisfaction-survey.handler.js';
import { SatisfactionTicketActivityHandler } from './infrastructure/messaging/satisfaction-ticket-activity.handler.js';
import { createSatisfactionLowRatingNotificationsHandler, SatisfactionLowRatingNotificationsHandler } from './infrastructure/messaging/satisfaction-low-rating-notifications.handler.js';
import type { SatisfactionSurveyRepository } from './domain/satisfaction-survey.repository.js';
import { MongoSatisfactionSurveyRepository } from './infrastructure/persistence/mongo-satisfaction-survey.repository.js';
import { SatisfactionSurveySchema } from './infrastructure/persistence/satisfaction-survey.schema.js';
import type { SatisfactionSurveyDoc } from './infrastructure/persistence/satisfaction-survey.schema.js';
import { SendSatisfactionSurveyTaskHandler } from './infrastructure/scheduling/send-survey.task-handler.js';
import { RepositoryTicketSurveyContextReader } from './infrastructure/ticketing/ticket-survey-context.reader.js';
import { RepositoryTicketNumberReader } from './infrastructure/ticketing/ticket-number.reader.js';
import type { TicketNumberReader } from './application/ports/ticket-number.reader.js';
import {
  SATISFACTION_SURVEY_LINK,
  SATISFACTION_SURVEY_MODEL,
  SATISFACTION_SURVEY_RATE_LIMITER,
  SATISFACTION_SURVEY_REPOSITORY,
  SATISFACTION_SURVEY_TOKEN,
  TICKET_NUMBER_READER,
  TICKET_SURVEY_CONTEXT_READER,
} from './satisfaction.tokens.js';

const SURVEY_PUBLIC_RATE_LIMIT = { limit: 120, windowSeconds: 60, maxKeys: 10_000 };

@Injectable()
class SatisfactionHandlerRegistration implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(EVENT_HANDLER_REGISTRY) private readonly events: EventHandlerRegistry,
    @Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry,
    @Inject(SendSatisfactionSurvey) private readonly send: SendSatisfactionSurvey,
    @Inject(SCHEDULER) private readonly scheduler: Scheduler,
    @Inject(TICKET_REPLY_SETTINGS_DIRECTORY) private readonly products: ReplySettingsDirectory,
    @Inject(TICKET_ACTIVITY_STORE) private readonly activity: TicketActivityStore,
    @Inject(SATISFACTION_SURVEY_REPOSITORY) private readonly surveys: SatisfactionSurveyRepository,
    @Inject(NotifyAgents) private readonly notify: NotifyAgents,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(satisfactionEventSchemas)) this.schemas.register(type, schema);
    for (const [type, schema] of Object.entries(satisfactionEventSchemasV2)) this.schemas.register(type, schema, 2); // ADR-0089 §1
    this.tasks.register(new SendSatisfactionSurveyTaskHandler(this.send));
    this.events.register(new ScheduleSatisfactionSurveyHandler(this.scheduler, this.products));
    this.events.register(new SatisfactionTicketActivityHandler(this.activity, this.surveys, this.clock));
    this.events.register(
      createSatisfactionLowRatingNotificationsHandler(this.notify, this.products, this.surveys, this.clock, new NestAppLogger(SatisfactionLowRatingNotificationsHandler.name)),
    );
  }
}

@Module({
  imports: [MongoModule, EventingModule, SharedModule, SchedulingModule, ProductsModule, ProductErasureModule, PersonalDataHoldersModule, ContactsModule, TicketStoreModule, TicketingModule, NotificationsModule, SecretSealingModule, ConfigModule.forFeature(secretSealingConfig), ConfigModule.forFeature(apiPublicUrlConfig)],
  controllers: [PublicSatisfactionSurveyController],
  providers: [
    // ADR-0115 §3: a deleted product takes its surveys with it (none without tickets).
    productEraserRegistration('satisfaction', (tenants: TenantContext, surveys: Model<object>) => satisfactionSurveyProductEraser(new TenantScopedCollection(surveys, tenants)), [TENANT_CONTEXT, SATISFACTION_SURVEY_MODEL]),
    // ADR-0191 §4: who erases a person from the surveys.
    personalDataHolderRegistration('satisfaction', (tenants: TenantContext, surveys: Model<SatisfactionSurveyDoc>) => new SatisfactionPersonalDataHolder(new TenantScopedCollection(surveys, tenants)), [TENANT_CONTEXT, SATISFACTION_SURVEY_MODEL]),
    personDataSourceRegistration('satisfaction', (tenants: TenantContext, surveys: Model<SatisfactionSurveyDoc>) => new SatisfactionPersonDataSource(new TenantScopedCollection(surveys, tenants)), [TENANT_CONTEXT, SATISFACTION_SURVEY_MODEL]),
    { provide: SATISFACTION_SURVEY_MODEL, useFactory: (models: TenantModels) => models.model<SatisfactionSurveyDoc>('SatisfactionSurvey', SatisfactionSurveySchema), inject: [TENANT_MODELS] },
    {
      provide: SATISFACTION_SURVEY_REPOSITORY,
      useFactory: (model: Model<SatisfactionSurveyDoc>, writer: AggregateWriter, tenants: TenantContext) =>
        new MongoSatisfactionSurveyRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [SATISFACTION_SURVEY_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    {
      provide: TICKET_NUMBER_READER,
      useFactory: (tickets: TicketRepository) => new RepositoryTicketNumberReader(tickets),
      inject: [TICKET_REPOSITORY],
    },
    {
      provide: TICKET_SURVEY_CONTEXT_READER,
      useFactory: (tickets: TicketRepository, messages: MessageRepository, contacts: ContactRepository) => new RepositoryTicketSurveyContextReader(tickets, messages, contacts),
      inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY, CONTACT_REPOSITORY],
    },
    {
      provide: SATISFACTION_SURVEY_TOKEN,
      useFactory: (config: ConfigType<typeof secretSealingConfig>) => createSatisfactionSurveyTokenIssuer(config),
      inject: [secretSealingConfig.KEY],
    },
    {
      provide: SATISFACTION_SURVEY_RATE_LIMITER,
      useFactory: (clock: Clock) => new InMemoryRateLimiter(clock, SURVEY_PUBLIC_RATE_LIMIT),
      inject: [CLOCK],
    },
    {
      provide: SATISFACTION_SURVEY_LINK,
      useFactory: (config: ConfigType<typeof apiPublicUrlConfig>, tokens: SatisfactionSurveyTokenIssuer) =>
        new ConfigSatisfactionSurveyLink(config.publicUrl ?? 'http://localhost:3000', tokens),
      inject: [apiPublicUrlConfig.KEY, SATISFACTION_SURVEY_TOKEN],
    },
    {
      provide: GetSatisfactionSurveyPage,
      useFactory: (surveys: MongoSatisfactionSurveyRepository, tickets: TicketNumberReader, settings: ReplySettingsDirectory, appearances: PublicPageAppearanceDirectory) =>
        new GetSatisfactionSurveyPage(surveys, tickets, settings, appearances),
      inject: [SATISFACTION_SURVEY_REPOSITORY, TICKET_NUMBER_READER, TICKET_REPLY_SETTINGS_DIRECTORY, TICKET_PUBLIC_PAGE_APPEARANCE_DIRECTORY],
    },
    {
      provide: SubmitSatisfactionSurveyRating,
      useFactory: (surveys: MongoSatisfactionSurveyRepository, settings: ReplySettingsDirectory, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
        new SubmitSatisfactionSurveyRating(surveys, settings, unitOfWork, contexts),
      inject: [SATISFACTION_SURVEY_REPOSITORY, TICKET_REPLY_SETTINGS_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    SatisfactionSurveyAddressGuard,
    SatisfactionSurveyTokenGuard,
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
        dispatcher: InProcessEventDispatcher,
      ) => new SendSatisfactionSurvey(tickets, surveys, products, notices, noticeLog, links, events, unitOfWork, contexts, new NestAppLogger(SendSatisfactionSurvey.name), dispatcher),
      inject: [TICKET_SURVEY_CONTEXT_READER, SATISFACTION_SURVEY_REPOSITORY, TICKET_REPLY_SETTINGS_DIRECTORY, SendSystemNotice, SYSTEM_NOTICE_LOG, SATISFACTION_SURVEY_LINK, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, EVENT_DISPATCHER],
    },
    SatisfactionHandlerRegistration,
  ],
})
export class SatisfactionModule {}
