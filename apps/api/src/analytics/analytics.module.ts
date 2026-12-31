import { Inject, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import type { Model } from 'mongoose';
import { EscalationStoreModule } from '../escalations/escalation-store.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { ApiKeyGuard } from '../identity/infrastructure/http/api-key.guard.js';
import { ProductsModule } from '../products/products.module.js';
import { PRODUCT_REPOSITORY, PRODUCT_SLA_READER, STATUS_CATALOG_REPOSITORY, TAG_CATALOG_REPOSITORY, TICKET_STATUS_DIRECTORY, TOPIC_TREE_REPOSITORY } from '../products/products.tokens.js';
import type { ProductSlaReader } from '../products/application/ports/product-sla.reader.js';
import type { StatusCatalogRepository } from '../products/domain/status-catalog.repository.js';
import type { ProductRepository } from '../products/domain/product.repository.js';
import type { TagCatalogRepository } from '../products/domain/tag-catalog.repository.js';
import type { TopicTreeRepository } from '../products/domain/topic-tree.repository.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import { EVENT_HANDLER_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { Clock } from '../shared/kernel/clock.js';
import { SharedModule } from '../shared/shared.module.js';
import { TicketAccessPolicy } from '../ticketing/application/ticket-access.policy.js';
import type { TicketRepository } from '../ticketing/domain/ticket.repository.js';
import { TicketStoreModule } from '../ticketing/ticket-store.module.js';
import { TICKET_REPOSITORY } from '../ticketing/ticketing.tokens.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { GetInternalRequestMetrics } from './application/get-internal-request-metrics.js';
import { GetResolutionIndicators } from './application/get-resolution-indicators.js';
import { GetSatisfactionSurveyBreakdown } from './application/get-satisfaction-survey-breakdown.js';
import { GetSatisfactionSurveyMetrics } from './application/get-satisfaction-survey-metrics.js';
import { GetSupportIndicators } from './application/get-support-indicators.js';
import { GetTicketTimeInStatus } from './application/get-ticket-time-in-status.js';
import { GetTimeInStatusMetrics } from './application/get-time-in-status-metrics.js';
import type { CsatSurveyFactStore } from './application/ports/csat-survey-fact.store.js';
import type { ResolutionTicketsReader } from './application/ports/resolution-tickets.reader.js';
import type { StatusCategoryLookup } from './application/ports/status-category.lookup.js';
import type { SupportEscalationsReader } from './application/ports/support-escalations.reader.js';
import type { SupportTicketCountsReader } from './application/ports/support-ticket-counts.reader.js';
import type { TicketDependencyFactStore } from './application/ports/ticket-dependency-fact.store.js';
import type { TicketStatusFactStore } from './application/ports/ticket-status-fact.store.js';
import { SatisfactionReportPolicy } from './application/satisfaction-report.policy.js';
import { InternalRequestMetricsController } from './infrastructure/http/internal-request-metrics.controller.js';
import { ResolutionIndicatorsController } from './infrastructure/http/resolution-indicators.controller.js';
import { SupportIndicatorsController } from './infrastructure/http/support-indicators.controller.js';
import { TicketTimeInStatusController } from './infrastructure/http/ticket-time-in-status.controller.js';
import { TimeInStatusMetricsController } from './infrastructure/http/time-in-status-metrics.controller.js';
import { ProductsStatusCategoryLookup } from './infrastructure/products/products-status-category.lookup.js';
import { ProductCalendarReaderOverSla } from './infrastructure/products/product-calendar.reader.js';
import { ProductsStatusNamesReader } from './infrastructure/products/status-names.reader.js';
import { RepositoryProductNameReader } from './infrastructure/products/repository-product-name.reader.js';
import { RepositoryProductReportAccessReader } from './infrastructure/products/repository-product-report-access.reader.js';
import { RepositoryResolutionCatalogReader } from './infrastructure/products/repository-resolution-catalog.reader.js';
import { RepositoryTimeInStatusReportAccessReader } from './infrastructure/products/repository-time-in-status-report-access.reader.js';
import { RepositoryTicketTimeInStatusAccess } from './infrastructure/ticketing/repository-ticket-time-in-status.access.js';
import { CsatSurveyFactsHandler } from './infrastructure/messaging/csat-survey-facts.handler.js';
import { TicketDependencyFactsHandler } from './infrastructure/messaging/ticket-dependency-facts.handler.js';
import { InitialReportDashboardHandler } from './infrastructure/messaging/initial-report-dashboard.handler.js';
import { TicketStatusFactsHandler } from './infrastructure/messaging/ticket-status-facts.handler.js';
import { CsatSurveyFactSchema } from './infrastructure/persistence/csat-survey-fact.schema.js';
import type { CsatSurveyFactDoc } from './infrastructure/persistence/csat-survey-fact.schema.js';
import { MongoCsatSurveyFactStore } from './infrastructure/persistence/mongo-csat-survey-fact.store.js';
import { MongoTicketDependencyFactStore } from './infrastructure/persistence/mongo-ticket-dependency-fact.store.js';
import { MongoTicketStatusFactStore } from './infrastructure/persistence/mongo-ticket-status-fact.store.js';
import { TicketDependencyFactSchema } from './infrastructure/persistence/ticket-dependency-fact.schema.js';
import type { TicketDependencyFactDoc } from './infrastructure/persistence/ticket-dependency-fact.schema.js';
import { TicketStatusFactSchema } from './infrastructure/persistence/ticket-status-fact.schema.js';
import type { TicketStatusFactDoc } from './infrastructure/persistence/ticket-status-fact.schema.js';
import { CSAT_SURVEY_FACT_MODEL, CSAT_SURVEY_FACT_STORE, REPORT_DASHBOARD_REPOSITORY, REPORT_DASHBOARD_SEEDS, RESOLUTION_TICKETS_READER, SUPPORT_ESCALATIONS_READER, SUPPORT_TICKET_COUNTS_READER, TICKET_DEPENDENCY_FACT_MODEL, TICKET_DEPENDENCY_FACT_STORE, TICKET_STATUS_FACT_STORE, STATUS_CATEGORY_LOOKUP } from './analytics.tokens.js';
import { SeedInitialReportDashboard } from './application/seed-initial-report-dashboard.js';
import type { ReportDashboardSeeds } from './domain/initial-report-dashboard.js';
import type { ReportDashboardRepository } from './domain/report-dashboard.repository.js';
import { ReportDashboardStoreModule } from './report-dashboard-store.module.js';

@Injectable()
class AnalyticsHandlerRegistration implements OnModuleInit {
  constructor(
    @Inject(EVENT_HANDLER_REGISTRY) private readonly events: EventHandlerRegistry,
    @Inject(CSAT_SURVEY_FACT_STORE) private readonly facts: CsatSurveyFactStore,
    @Inject(TICKET_DEPENDENCY_FACT_STORE) private readonly dependencies: TicketDependencyFactStore,
    @Inject(TICKET_STATUS_FACT_STORE) private readonly statuses: TicketStatusFactStore,
    @Inject(STATUS_CATEGORY_LOOKUP) private readonly categories: StatusCategoryLookup,
    @Inject(SeedInitialReportDashboard) private readonly initialDashboards: SeedInitialReportDashboard,
  ) {}

  onModuleInit(): void {
    this.events.register(new CsatSurveyFactsHandler(this.facts));
    this.events.register(new TicketDependencyFactsHandler(this.dependencies));
    this.events.register(new TicketStatusFactsHandler(this.statuses, this.categories, new NestAppLogger(TicketStatusFactsHandler.name)));
    this.events.register(new InitialReportDashboardHandler(this.initialDashboards));
  }
}

/**
 * Read models for statistics (ADR-0089 §1): projections of outbox events that `analytics` owns, never another context's collections. The first one is the
 * CSAT projection behind the satisfaction report; its event contracts are registered by the satisfaction context, which writes them. The second one is the
 * dependency projection behind the internal request metrics (ADR-0110 §6), fed by the ticketing events of a dependency. The third one is the status projection
 * behind the time in each status (ADR-0114), fed by the ticketing events that put a ticket into a state; the category of a status comes from `products`.
 */
@Module({
  imports: [MongoModule, EventingModule, SharedModule, ProductsModule, IdentityModule, TicketStoreModule, EscalationStoreModule, ReportDashboardStoreModule],
  controllers: [InternalRequestMetricsController, ResolutionIndicatorsController, SupportIndicatorsController, TicketTimeInStatusController, TimeInStatusMetricsController],
  providers: [
    { provide: CSAT_SURVEY_FACT_MODEL, useFactory: (models: TenantModels) => models.model<CsatSurveyFactDoc>('CsatSurveyFact', CsatSurveyFactSchema), inject: [TENANT_MODELS] },
    {
      provide: CSAT_SURVEY_FACT_STORE,
      useFactory: (model: Model<CsatSurveyFactDoc>, tenants: TenantContext) => new MongoCsatSurveyFactStore(new TenantScopedCollection(model, tenants)),
      inject: [CSAT_SURVEY_FACT_MODEL, TENANT_CONTEXT],
    },
    {
      provide: GetSatisfactionSurveyMetrics,
      useFactory: (facts: CsatSurveyFactStore, products: ProductRepository) => new GetSatisfactionSurveyMetrics(facts, new RepositoryProductReportAccessReader(products), new SatisfactionReportPolicy()),
      inject: [CSAT_SURVEY_FACT_STORE, PRODUCT_REPOSITORY],
    },
    {
      provide: GetSatisfactionSurveyBreakdown,
      useFactory: (facts: CsatSurveyFactStore, products: ProductRepository) => new GetSatisfactionSurveyBreakdown(facts, new RepositoryProductReportAccessReader(products), new SatisfactionReportPolicy()),
      inject: [CSAT_SURVEY_FACT_STORE, PRODUCT_REPOSITORY],
    },
    {
      provide: TICKET_DEPENDENCY_FACT_MODEL,
      useFactory: (models: TenantModels) => models.model<TicketDependencyFactDoc>('TicketDependencyFact', TicketDependencyFactSchema),
      inject: [TENANT_MODELS],
    },
    {
      provide: TICKET_DEPENDENCY_FACT_STORE,
      useFactory: (model: Model<TicketDependencyFactDoc>, tenants: TenantContext) => new MongoTicketDependencyFactStore(new TenantScopedCollection(model, tenants)),
      inject: [TICKET_DEPENDENCY_FACT_MODEL, TENANT_CONTEXT],
    },
    {
      provide: TICKET_STATUS_FACT_STORE,
      useFactory: (models: TenantModels, tenants: TenantContext) =>
        new MongoTicketStatusFactStore(new TenantScopedCollection(models.model<TicketStatusFactDoc>('TicketStatusFact', TicketStatusFactSchema), tenants)),
      inject: [TENANT_MODELS, TENANT_CONTEXT],
    },
    {
      provide: STATUS_CATEGORY_LOOKUP,
      useFactory: (statuses: ConstructorParameters<typeof ProductsStatusCategoryLookup>[0]) => new ProductsStatusCategoryLookup(statuses),
      inject: [TICKET_STATUS_DIRECTORY],
    },
    {
      provide: GetInternalRequestMetrics,
      useFactory: (facts: TicketDependencyFactStore, products: ProductRepository, clock: Clock) =>
        new GetInternalRequestMetrics(facts, new RepositoryProductReportAccessReader(products), new RepositoryProductNameReader(products), new SatisfactionReportPolicy(), clock),
      inject: [TICKET_DEPENDENCY_FACT_STORE, PRODUCT_REPOSITORY, CLOCK],
    },
    // ADR-0114: the ticket view. Who reads a ticket is `TicketAccessPolicy` over the ticketing store (ADR-0063), the calendar and the status names come through `products`.
    {
      provide: GetTicketTimeInStatus,
      useFactory: (facts: TicketStatusFactStore, tickets: TicketRepository, catalogs: StatusCatalogRepository, sla: ProductSlaReader, products: ProductRepository, clock: Clock) =>
        new GetTicketTimeInStatus(facts, new RepositoryTicketTimeInStatusAccess(tickets, new TicketAccessPolicy()), new ProductsStatusNamesReader(catalogs), new ProductCalendarReaderOverSla(sla), new RepositoryProductNameReader(products), clock),
      inject: [TICKET_STATUS_FACT_STORE, TICKET_REPOSITORY, STATUS_CATALOG_REPOSITORY, PRODUCT_SLA_READER, PRODUCT_REPOSITORY, CLOCK],
    },
    // ADR-0114: the report of a product. Who reads it is the minimum role of the product's own time in status setting (`SatisfactionReportPolicy.member/check`).
    {
      provide: GetTimeInStatusMetrics,
      useFactory: (facts: TicketStatusFactStore, products: ProductRepository, sla: ProductSlaReader, clock: Clock) =>
        new GetTimeInStatusMetrics(facts, new RepositoryTimeInStatusReportAccessReader(products), new ProductCalendarReaderOverSla(sla), new SatisfactionReportPolicy(), clock),
      inject: [TICKET_STATUS_FACT_STORE, PRODUCT_REPOSITORY, PRODUCT_SLA_READER, CLOCK],
    },
    // ADR-0164: the support counts of a day for a consumer with an API key. The tickets and the escalations answer through ports of their own contexts.
    ApiKeyGuard,
    {
      provide: GetSupportIndicators,
      useFactory: (
        statuses: TicketStatusFactStore,
        requests: TicketDependencyFactStore,
        surveys: CsatSurveyFactStore,
        tickets: SupportTicketCountsReader,
        escalations: SupportEscalationsReader,
        sla: ProductSlaReader,
        products: ProductRepository,
        clock: Clock,
      ) => new GetSupportIndicators(statuses, requests, surveys, tickets, escalations, new ProductCalendarReaderOverSla(sla), new RepositoryProductNameReader(products), clock),
      inject: [TICKET_STATUS_FACT_STORE, TICKET_DEPENDENCY_FACT_STORE, CSAT_SURVEY_FACT_STORE, SUPPORT_TICKET_COUNTS_READER, SUPPORT_ESCALATIONS_READER, PRODUCT_SLA_READER, PRODUCT_REPOSITORY, CLOCK],
    },
    // ADR-0165: the first resolutions of a day by topic. The tickets answer through a port of their context; tags and topics come through `products`.
    {
      provide: GetResolutionIndicators,
      useFactory: (
        statuses: TicketStatusFactStore,
        requests: TicketDependencyFactStore,
        tickets: ResolutionTicketsReader,
        tags: TagCatalogRepository,
        topics: TopicTreeRepository,
        sla: ProductSlaReader,
        clock: Clock,
      ) => new GetResolutionIndicators(statuses, requests, tickets, new RepositoryResolutionCatalogReader(tags, topics), new ProductCalendarReaderOverSla(sla), clock),
      inject: [TICKET_STATUS_FACT_STORE, TICKET_DEPENDENCY_FACT_STORE, RESOLUTION_TICKETS_READER, TAG_CATALOG_REPOSITORY, TOPIC_TREE_REPOSITORY, PRODUCT_SLA_READER, CLOCK],
    },
    // ADR-0192 §7: «General», for a new product.
    {
      provide: SeedInitialReportDashboard,
      useFactory: (dashboards: ReportDashboardRepository, seeds: ReportDashboardSeeds, products: ProductRepository, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
        new SeedInitialReportDashboard({ dashboards, seeds, products: new RepositoryProductNameReader(products), unitOfWork, contexts }),
      inject: [REPORT_DASHBOARD_REPOSITORY, REPORT_DASHBOARD_SEEDS, PRODUCT_REPOSITORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    AnalyticsHandlerRegistration,
  ],
  exports: [GetSatisfactionSurveyMetrics, GetSatisfactionSurveyBreakdown],
})
export class AnalyticsModule {}
