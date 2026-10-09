import { Module } from '@nestjs/common';
import type { Connection, Model } from 'mongoose';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { AGGREGATE_WRITER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { MONGO_CONNECTION } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { EnsureTenant } from './application/ensure-tenant.js';
import type { TenantRepository } from './domain/tenant.repository.js';
import { DefaultTenantSeeder } from './infrastructure/default-tenant.seeder.js';
import { MongoTenantRepository } from './infrastructure/persistence/mongo-tenant.repository.js';
import { TenantSchema } from './infrastructure/persistence/tenant.schema.js';
import type { TenantDoc } from './infrastructure/persistence/tenant.schema.js';
import { TENANT_MODEL, TENANT_REPOSITORY } from './tenancy.tokens.js';

/**
 * The tenancy context (ADR-0030): the `Tenant` aggregate, the `tenants` collection and the seeder of the default tenant of single mode. Seeders whose
 * data belongs to the default tenant inject `DefaultTenantSeeder` and await `seed()` first.
 */
@Module({
  imports: [MongoModule, EventingModule],
  providers: [
    { provide: TENANT_MODEL, useFactory: (connection: Connection) => connection.model<TenantDoc>('Tenant', TenantSchema), inject: [MONGO_CONNECTION] },
    {
      provide: TENANT_REPOSITORY,
      useFactory: (model: Model<TenantDoc>, writer: AggregateWriter) => new MongoTenantRepository(model, writer),
      inject: [TENANT_MODEL, AGGREGATE_WRITER],
    },
    { provide: EnsureTenant, useFactory: (tenants: TenantRepository) => new EnsureTenant(tenants), inject: [TENANT_REPOSITORY] },
    { provide: DefaultTenantSeeder, useFactory: (ensure: EnsureTenant) => new DefaultTenantSeeder(ensure), inject: [EnsureTenant] },
  ],
  exports: [TENANT_REPOSITORY, DefaultTenantSeeder],
})
export class TenancyModule {}
