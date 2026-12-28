import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { bulletinsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { GLOBAL_DIRECTORY } from '../shared/infrastructure/directory/directory.tokens.js';
import type { DirectoryWriter } from '../shared/infrastructure/directory/global-directory.js';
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
  BULLETIN_MODEL,
  BULLETIN_STORE,
  MONITORED_SERVICE_MODEL,
  MONITORED_SERVICE_STORE,
  MONITORING_ALERT_MODEL,
  MONITORING_ALERT_STORE,
  MONITORING_CONNECTION_MODEL,
  MONITORING_CONNECTION_STORE,
  MONITORING_SIGNAL_MODEL,
  MONITORING_SIGNAL_STORE,
  SERVICE_CATALOG_MODEL,
  SERVICE_CATALOG_REPOSITORY,
  STATUS_PAGES_MODEL,
  STATUS_PAGES_REPOSITORY,
} from './bulletins.tokens.js';
import { BulletinSchema } from './infrastructure/persistence/bulletin.schema.js';
import type { BulletinDoc } from './infrastructure/persistence/bulletin.schema.js';
import { MongoBulletinStore } from './infrastructure/persistence/mongo-bulletin.store.js';
import { MongoMonitoredServiceStore } from './infrastructure/persistence/mongo-monitored-service.store.js';
import { MongoMonitoringAlertStore } from './infrastructure/persistence/mongo-monitoring-alert.store.js';
import { MongoMonitoringConnectionStore } from './infrastructure/persistence/mongo-monitoring-connection.store.js';
import { MongoMonitoringSignalStore } from './infrastructure/persistence/mongo-monitoring-signal.store.js';
import { MongoServiceCatalogRepository } from './infrastructure/persistence/mongo-service-catalog.repository.js';
import { MongoStatusPagesRepository } from './infrastructure/persistence/mongo-status-pages.repository.js';
import { MonitoredServiceSchema } from './infrastructure/persistence/monitored-service.schema.js';
import type { MonitoredServiceDoc } from './infrastructure/persistence/monitored-service.schema.js';
import { MonitoringAlertSchema } from './infrastructure/persistence/monitoring-alert.schema.js';
import type { MonitoringAlertDoc } from './infrastructure/persistence/monitoring-alert.schema.js';
import { MonitoringConnectionSchema } from './infrastructure/persistence/monitoring-connection.schema.js';
import type { MonitoringConnectionDoc } from './infrastructure/persistence/monitoring-connection.schema.js';
import { MonitoringSignalSchema } from './infrastructure/persistence/monitoring-signal.schema.js';
import type { MonitoringSignalDoc } from './infrastructure/persistence/monitoring-signal.schema.js';
import { ServiceCatalogSchema } from './infrastructure/persistence/service-catalog.schema.js';
import type { ServiceCatalogDoc } from './infrastructure/persistence/service-catalog.schema.js';
import { StatusPagesSchema } from './infrastructure/persistence/status-pages.schema.js';
import type { StatusPagesDoc } from './infrastructure/persistence/status-pages.schema.js';

/** Registers the payload contract of every bulletins event before the dispatcher starts (ADR-0021): an event without one is refused by the outbox mapper. */
@Injectable()
class BulletinsEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(bulletinsEventSchemas)) this.schemas.register(type, schema);
  }
}

/** The stores of Shirase, its components, its bulletins, its connections with the monitoring, their signals, their alerts, its services and its public pages (ADR-0173 §2, §3, §6, §7, §8): a module of its own, like the other stores. */
@Module({
  imports: [MongoModule, EventingModule],
  providers: [
    { provide: SERVICE_CATALOG_MODEL, useFactory: (models: TenantModels) => models.model<ServiceCatalogDoc>('ServiceCatalog', ServiceCatalogSchema), inject: [TENANT_MODELS] },
    {
      provide: SERVICE_CATALOG_REPOSITORY,
      useFactory: (model: Model<ServiceCatalogDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoServiceCatalogRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [SERVICE_CATALOG_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    { provide: BULLETIN_MODEL, useFactory: (models: TenantModels) => models.model<BulletinDoc>('Bulletin', BulletinSchema), inject: [TENANT_MODELS] },
    {
      provide: BULLETIN_STORE,
      useFactory: (model: Model<BulletinDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoBulletinStore(new TenantScopedCollection(model, tenants), writer),
      inject: [BULLETIN_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    { provide: MONITORING_CONNECTION_MODEL, useFactory: (models: TenantModels) => models.model<MonitoringConnectionDoc>('MonitoringConnection', MonitoringConnectionSchema), inject: [TENANT_MODELS] },
    {
      provide: MONITORING_CONNECTION_STORE,
      useFactory: (model: Model<MonitoringConnectionDoc>, writer: AggregateWriter, tenants: TenantContext, directory: DirectoryWriter) =>
        new MongoMonitoringConnectionStore(new TenantScopedCollection(model, tenants), writer, directory),
      inject: [MONITORING_CONNECTION_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT, GLOBAL_DIRECTORY],
    },
    { provide: MONITORED_SERVICE_MODEL, useFactory: (models: TenantModels) => models.model<MonitoredServiceDoc>('MonitoredService', MonitoredServiceSchema), inject: [TENANT_MODELS] },
    {
      provide: MONITORED_SERVICE_STORE,
      useFactory: (model: Model<MonitoredServiceDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoMonitoredServiceStore(new TenantScopedCollection(model, tenants), writer),
      inject: [MONITORED_SERVICE_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    { provide: MONITORING_SIGNAL_MODEL, useFactory: (models: TenantModels) => models.model<MonitoringSignalDoc>('MonitoringSignal', MonitoringSignalSchema), inject: [TENANT_MODELS] },
    {
      provide: MONITORING_SIGNAL_STORE,
      useFactory: (signals: Model<MonitoringSignalDoc>, connections: Model<MonitoringConnectionDoc>, tenants: TenantContext) =>
        new MongoMonitoringSignalStore(new TenantScopedCollection(signals, tenants), new TenantScopedCollection(connections, tenants)),
      inject: [MONITORING_SIGNAL_MODEL, MONITORING_CONNECTION_MODEL, TENANT_CONTEXT],
    },
    { provide: MONITORING_ALERT_MODEL, useFactory: (models: TenantModels) => models.model<MonitoringAlertDoc>('MonitoringAlert', MonitoringAlertSchema), inject: [TENANT_MODELS] },
    {
      provide: MONITORING_ALERT_STORE,
      useFactory: (model: Model<MonitoringAlertDoc>, tenants: TenantContext) => new MongoMonitoringAlertStore(new TenantScopedCollection(model, tenants)),
      inject: [MONITORING_ALERT_MODEL, TENANT_CONTEXT],
    },
    { provide: STATUS_PAGES_MODEL, useFactory: (models: TenantModels) => models.model<StatusPagesDoc>('StatusPages', StatusPagesSchema), inject: [TENANT_MODELS] },
    {
      provide: STATUS_PAGES_REPOSITORY,
      useFactory: (model: Model<StatusPagesDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoStatusPagesRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [STATUS_PAGES_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    BulletinsEventRegistration,
  ],
  exports: [SERVICE_CATALOG_REPOSITORY, BULLETIN_STORE, MONITORING_CONNECTION_STORE, MONITORED_SERVICE_STORE, MONITORING_SIGNAL_STORE, MONITORING_ALERT_STORE, STATUS_PAGES_REPOSITORY],
})
export class BulletinsStoreModule {}
