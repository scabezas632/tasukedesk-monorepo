import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import type { Connection, Model } from 'mongoose';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { AGGREGATE_WRITER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { MONGO_CONNECTION } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { tenancyConfig } from '../shared/infrastructure/tenancy/tenancy.config.js';
import { EnsureDefaultTenant } from './application/ensure-default-tenant.js';
import { ReservedTenantSlugs } from './domain/tenant.js';
import type { TenantRepository } from './domain/tenant.repository.js';
import { DefaultTenantSeeder } from './infrastructure/default-tenant.seeder.js';
import { MongoTenantRepository } from './infrastructure/persistence/mongo-tenant.repository.js';
import { TenantSchema } from './infrastructure/persistence/tenant.schema.js';
import type { TenantDoc } from './infrastructure/persistence/tenant.schema.js';
import { RESERVED_TENANT_SLUGS, TENANT_MODEL, TENANT_REPOSITORY } from './tenancy.tokens.js';

/**
 * The tenancy context (ADR-0030): the `Tenant` aggregate, the `tenants` collection and the seeder of the default tenant of single mode. Seeders whose
 * data belongs to the default tenant inject `DefaultTenantSeeder` and await `seed()` first.
 */
@Module({
  imports: [MongoModule, EventingModule, ConfigModule.forFeature(tenancyConfig)],
  providers: [
    { provide: TENANT_MODEL, useFactory: (connection: Connection) => connection.model<TenantDoc>('Tenant', TenantSchema), inject: [MONGO_CONNECTION] },
    {
      provide: TENANT_REPOSITORY,
      useFactory: (model: Model<TenantDoc>, writer: AggregateWriter) => new MongoTenantRepository(model, writer),
      inject: [TENANT_MODEL, AGGREGATE_WRITER],
    },
    // Built at boot from the validated configuration; whatever creates tenants (the operator API) passes it to `Tenant.create`.
    { provide: RESERVED_TENANT_SLUGS, useFactory: (config: ConfigType<typeof tenancyConfig>) => ReservedTenantSlugs.of(config.reservedSlugs), inject: [tenancyConfig.KEY] },
    { provide: EnsureDefaultTenant, useFactory: (tenants: TenantRepository) => new EnsureDefaultTenant(tenants), inject: [TENANT_REPOSITORY] },
    { provide: DefaultTenantSeeder, useFactory: (ensure: EnsureDefaultTenant) => new DefaultTenantSeeder(ensure), inject: [EnsureDefaultTenant] },
  ],
  exports: [TENANT_REPOSITORY, RESERVED_TENANT_SLUGS, DefaultTenantSeeder],
})
export class TenancyModule {}
