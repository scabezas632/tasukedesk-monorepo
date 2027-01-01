import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { analyticsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { ProductErasureModule, productEraserRegistration } from '../products/product-erasure.module.js';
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
import {
  ORGANIZATION_REPORT_DASHBOARD_MODEL,
  ORGANIZATION_REPORT_DASHBOARD_REPOSITORY,
  REPORT_DASHBOARD_MODEL,
  REPORT_DASHBOARD_REPOSITORY,
  REPORT_DASHBOARD_SEED_MODEL,
  REPORT_DASHBOARD_SEEDS,
} from './analytics.tokens.js';
import { MongoOrganizationReportDashboardRepository } from './infrastructure/persistence/mongo-organization-report-dashboard.repository.js';
import { MongoReportDashboardRepository } from './infrastructure/persistence/mongo-report-dashboard.repository.js';
import { MongoReportDashboardSeeds } from './infrastructure/persistence/mongo-report-dashboard-seeds.js';
import { OrganizationReportDashboardProductEraser } from './infrastructure/persistence/organization-report-dashboard-product-eraser.js';
import { OrganizationReportDashboardSchema } from './infrastructure/persistence/organization-report-dashboard.schema.js';
import type { OrganizationReportDashboardDoc } from './infrastructure/persistence/organization-report-dashboard.schema.js';
import { reportDashboardProductEraser } from './infrastructure/persistence/report-dashboard-product-eraser.js';
import { ReportDashboardSeedSchema } from './infrastructure/persistence/report-dashboard-seed.schema.js';
import type { ReportDashboardSeedDoc } from './infrastructure/persistence/report-dashboard-seed.schema.js';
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
  imports: [MongoModule, EventingModule, ProductErasureModule],
  providers: [
    { provide: REPORT_DASHBOARD_MODEL, useFactory: (models: TenantModels) => models.model<ReportDashboardDoc>('ReportDashboard', ReportDashboardSchema), inject: [TENANT_MODELS] },
    {
      provide: REPORT_DASHBOARD_REPOSITORY,
      useFactory: (model: Model<ReportDashboardDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoReportDashboardRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [REPORT_DASHBOARD_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    // ADR-0192 §8: the ones of several products, which are of the organization.
    {
      provide: ORGANIZATION_REPORT_DASHBOARD_MODEL,
      useFactory: (models: TenantModels) => models.model<OrganizationReportDashboardDoc>('OrganizationReportDashboard', OrganizationReportDashboardSchema),
      inject: [TENANT_MODELS],
    },
    {
      provide: ORGANIZATION_REPORT_DASHBOARD_REPOSITORY,
      useFactory: (model: Model<OrganizationReportDashboardDoc>, writer: AggregateWriter, tenants: TenantContext) =>
        new MongoOrganizationReportDashboardRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [ORGANIZATION_REPORT_DASHBOARD_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    // ADR-0192 §7: the products that got their initial dashboard.
    { provide: REPORT_DASHBOARD_SEED_MODEL, useFactory: (models: TenantModels) => models.model<ReportDashboardSeedDoc>('ReportDashboardSeed', ReportDashboardSeedSchema), inject: [TENANT_MODELS] },
    {
      provide: REPORT_DASHBOARD_SEEDS,
      useFactory: (model: Model<ReportDashboardSeedDoc>, tenants: TenantContext) => new MongoReportDashboardSeeds(new TenantScopedCollection(model, tenants)),
      inject: [REPORT_DASHBOARD_SEED_MODEL, TENANT_CONTEXT],
    },
    AnalyticsEventRegistration,
    // ADR-0115 §3: what a deleted product takes with it here.
    productEraserRegistration(
      'report-dashboards',
      (tenants: TenantContext, dashboards: Model<object>, seeds: Model<object>) =>
        reportDashboardProductEraser({ dashboards: new TenantScopedCollection(dashboards, tenants), seeds: new TenantScopedCollection(seeds, tenants) }),
      [TENANT_CONTEXT, REPORT_DASHBOARD_MODEL, REPORT_DASHBOARD_SEED_MODEL],
    ),
    productEraserRegistration(
      'organization-report-dashboards',
      (tenants: TenantContext, dashboards: Model<OrganizationReportDashboardDoc>) => new OrganizationReportDashboardProductEraser(new TenantScopedCollection(dashboards, tenants)),
      [TENANT_CONTEXT, ORGANIZATION_REPORT_DASHBOARD_MODEL],
    ),
  ],
  exports: [REPORT_DASHBOARD_REPOSITORY, REPORT_DASHBOARD_SEEDS, ORGANIZATION_REPORT_DASHBOARD_REPOSITORY],
})
export class ReportDashboardStoreModule {}
