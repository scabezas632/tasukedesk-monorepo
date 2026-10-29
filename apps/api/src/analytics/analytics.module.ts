import { Inject, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import type { Model } from 'mongoose';
import { ProductsModule } from '../products/products.module.js';
import { PRODUCT_REPOSITORY } from '../products/products.tokens.js';
import type { ProductRepository } from '../products/domain/product.repository.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import { EVENT_HANDLER_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { TENANT_MODELS } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { GetSatisfactionSurveyBreakdown } from './application/get-satisfaction-survey-breakdown.js';
import { GetSatisfactionSurveyMetrics } from './application/get-satisfaction-survey-metrics.js';
import type { CsatSurveyFactStore } from './application/ports/csat-survey-fact.store.js';
import { SatisfactionReportPolicy } from './application/satisfaction-report.policy.js';
import { RepositoryProductReportAccessReader } from './infrastructure/products/repository-product-report-access.reader.js';
import { CsatSurveyFactsHandler } from './infrastructure/messaging/csat-survey-facts.handler.js';
import { CsatSurveyFactSchema } from './infrastructure/persistence/csat-survey-fact.schema.js';
import type { CsatSurveyFactDoc } from './infrastructure/persistence/csat-survey-fact.schema.js';
import { MongoCsatSurveyFactStore } from './infrastructure/persistence/mongo-csat-survey-fact.store.js';
import { CSAT_SURVEY_FACT_MODEL, CSAT_SURVEY_FACT_STORE } from './analytics.tokens.js';

@Injectable()
class AnalyticsHandlerRegistration implements OnModuleInit {
  constructor(
    @Inject(EVENT_HANDLER_REGISTRY) private readonly events: EventHandlerRegistry,
    @Inject(CSAT_SURVEY_FACT_STORE) private readonly facts: CsatSurveyFactStore,
  ) {}

  onModuleInit(): void {
    this.events.register(new CsatSurveyFactsHandler(this.facts));
  }
}

/**
 * Read models for statistics (ADR-0089 §1): projections of outbox events that `analytics` owns, never another context's collections. The first one is the
 * CSAT projection behind the satisfaction report; its event contracts are registered by the satisfaction context, which writes them.
 */
@Module({
  imports: [MongoModule, EventingModule, SharedModule, ProductsModule],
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
    AnalyticsHandlerRegistration,
  ],
  exports: [GetSatisfactionSurveyMetrics, GetSatisfactionSurveyBreakdown],
})
export class AnalyticsModule {}
