import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { privacyEventSchemas } from '@tasuke/contracts';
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
import { DataRetentionSchema } from './infrastructure/persistence/data-retention.schema.js';
import type { DataRetentionDoc } from './infrastructure/persistence/data-retention.schema.js';
import { MongoDataRetentionStore } from './infrastructure/persistence/mongo-data-retention.store.js';
import { ExternalRemovalSchema } from './infrastructure/persistence/external-removal.schema.js';
import type { ExternalRemovalDoc } from './infrastructure/persistence/external-removal.schema.js';
import { MongoExternalRemovals } from './infrastructure/persistence/mongo-external-removals.js';
import { MongoPersonalDataRequestStore } from './infrastructure/persistence/mongo-personal-data-request.store.js';
import { PersonalDataRequestSchema } from './infrastructure/persistence/personal-data-request.schema.js';
import type { PersonalDataRequestDoc } from './infrastructure/persistence/personal-data-request.schema.js';
import { DATA_RETENTION_MODEL, DATA_RETENTION_STORE, EXTERNAL_REMOVAL_MODEL, EXTERNAL_REMOVALS, PERSONAL_DATA_REQUEST_MODEL, PERSONAL_DATA_REQUEST_STORE } from './privacy.tokens.js';

/** Registers the payload contract of every privacy event before the dispatcher starts (ADR-0021): an event without one is refused by the outbox mapper. */
@Injectable()
class PrivacyEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(privacyEventSchemas)) this.schemas.register(type, schema);
  }
}

/** The stores of the requests about personal data, of how long data is kept and of what is left to remove outside (ADR-0191): apart from the use cases, so that a command may open them alone. */
@Module({
  imports: [MongoModule, EventingModule],
  providers: [
    { provide: PERSONAL_DATA_REQUEST_MODEL, useFactory: (models: TenantModels) => models.model<PersonalDataRequestDoc>('PersonalDataRequest', PersonalDataRequestSchema), inject: [TENANT_MODELS] },
    {
      provide: PERSONAL_DATA_REQUEST_STORE,
      useFactory: (model: Model<PersonalDataRequestDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoPersonalDataRequestStore(new TenantScopedCollection(model, tenants), writer),
      inject: [PERSONAL_DATA_REQUEST_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    { provide: DATA_RETENTION_MODEL, useFactory: (models: TenantModels) => models.model<DataRetentionDoc>('DataRetention', DataRetentionSchema), inject: [TENANT_MODELS] },
    {
      provide: DATA_RETENTION_STORE,
      useFactory: (model: Model<DataRetentionDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoDataRetentionStore(new TenantScopedCollection(model, tenants), writer),
      inject: [DATA_RETENTION_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    { provide: EXTERNAL_REMOVAL_MODEL, useFactory: (models: TenantModels) => models.model<ExternalRemovalDoc>('ExternalRemoval', ExternalRemovalSchema), inject: [TENANT_MODELS] },
    {
      provide: EXTERNAL_REMOVALS,
      useFactory: (model: Model<ExternalRemovalDoc>, tenants: TenantContext) => new MongoExternalRemovals(new TenantScopedCollection(model, tenants)),
      inject: [EXTERNAL_REMOVAL_MODEL, TENANT_CONTEXT],
    },
    PrivacyEventRegistration,
  ],
  exports: [DATA_RETENTION_STORE, EXTERNAL_REMOVALS, PERSONAL_DATA_REQUEST_STORE],
})
export class PrivacyStoreModule {}
