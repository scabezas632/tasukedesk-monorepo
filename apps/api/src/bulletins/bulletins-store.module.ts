import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { bulletinsEventSchemas } from '@tasuke/contracts';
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
import { SERVICE_CATALOG_MODEL, SERVICE_CATALOG_REPOSITORY } from './bulletins.tokens.js';
import { MongoServiceCatalogRepository } from './infrastructure/persistence/mongo-service-catalog.repository.js';
import { ServiceCatalogSchema } from './infrastructure/persistence/service-catalog.schema.js';
import type { ServiceCatalogDoc } from './infrastructure/persistence/service-catalog.schema.js';

/** Registers the payload contract of every bulletins event before the dispatcher starts (ADR-0021): an event without one is refused by the outbox mapper. */
@Injectable()
class BulletinsEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(bulletinsEventSchemas)) this.schemas.register(type, schema);
  }
}

/** The store of the components of Shirase (ADR-0173 §3): a module of its own, like the other stores. */
@Module({
  imports: [MongoModule, EventingModule],
  providers: [
    { provide: SERVICE_CATALOG_MODEL, useFactory: (models: TenantModels) => models.model<ServiceCatalogDoc>('ServiceCatalog', ServiceCatalogSchema), inject: [TENANT_MODELS] },
    {
      provide: SERVICE_CATALOG_REPOSITORY,
      useFactory: (model: Model<ServiceCatalogDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoServiceCatalogRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [SERVICE_CATALOG_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    BulletinsEventRegistration,
  ],
  exports: [SERVICE_CATALOG_REPOSITORY],
})
export class BulletinsStoreModule {}
