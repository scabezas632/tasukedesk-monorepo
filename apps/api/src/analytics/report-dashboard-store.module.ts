import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { analyticsEventSchemas } from '@tasuke/contracts';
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
import { REPORT_DASHBOARD_MODEL, REPORT_DASHBOARD_REPOSITORY } from './analytics.tokens.js';
import { MongoReportDashboardRepository } from './infrastructure/persistence/mongo-report-dashboard.repository.js';
import { ReportDashboardSchema } from './infrastructure/persistence/report-dashboard.schema.js';
import type { ReportDashboardDoc } from './infrastructure/persistence/report-dashboard.schema.js';

/** Registers the payload contract of every analytics event before the dispatcher starts (ADR-0021): an event without one is refused by the outbox mapper. */
@Injectable()
class AnalyticsEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(analyticsEventSchemas)) this.schemas.register(type, schema);
  }
}

/** The report dashboards store (ADR-0192): a module of its own, like the other stores, so that the erasure of a product and the seeds import it without a cycle. */
@Module({
  imports: [MongoModule, EventingModule],
  providers: [
    { provide: REPORT_DASHBOARD_MODEL, useFactory: (models: TenantModels) => models.model<ReportDashboardDoc>('ReportDashboard', ReportDashboardSchema), inject: [TENANT_MODELS] },
    {
      provide: REPORT_DASHBOARD_REPOSITORY,
      useFactory: (model: Model<ReportDashboardDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoReportDashboardRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [REPORT_DASHBOARD_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    AnalyticsEventRegistration,
  ],
  exports: [REPORT_DASHBOARD_MODEL, REPORT_DASHBOARD_REPOSITORY],
})
export class ReportDashboardStoreModule {}
