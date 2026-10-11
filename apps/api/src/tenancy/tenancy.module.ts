import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import type { Connection, Model } from 'mongoose';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { AGGREGATE_WRITER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { DIRECTORY_CONNECTION } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { tenancyConfig } from '../shared/infrastructure/tenancy/tenancy.config.js';
import { InMemoryRateLimiter } from '../shared/infrastructure/in-memory-rate-limiter.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK } from '../shared/shared.tokens.js';
import type { Clock } from '../shared/kernel/clock.js';
import { tenantLookupRateLimitConfig } from './infrastructure/config/tenant-lookup-rate-limit.config.js';
import { TenantLookupAddressGuard } from './infrastructure/http/tenant-lookup-address.guard.js';
import { TenantsController } from './infrastructure/http/tenants.controller.js';
import { EnsureDefaultTenant } from './application/ensure-default-tenant.js';
import { ReservedTenantSlugs } from './domain/tenant.js';
import type { TenantRepository } from './domain/tenant.repository.js';
import { DefaultTenantSeeder } from './infrastructure/default-tenant.seeder.js';
import { MongoTenantRepository } from './infrastructure/persistence/mongo-tenant.repository.js';
import { TenantSchema } from './infrastructure/persistence/tenant.schema.js';
import type { TenantDoc } from './infrastructure/persistence/tenant.schema.js';
import { RESERVED_TENANT_SLUGS, TENANT_LOOKUP_RATE_LIMITER, TENANT_MODEL, TENANT_REPOSITORY } from './tenancy.tokens.js';

/**
 * The tenancy context (ADR-0030): the `Tenant` aggregate, the `tenants` collection of the directory database and the seeder of the default tenant of single mode. Seeders whose
 * data belongs to the default tenant inject `DefaultTenantSeeder` and await `seed()` first. Hosted mode (S9) has no default tenant.
 */
@Module({
  imports: [MongoModule, EventingModule, SharedModule, ConfigModule.forFeature(tenancyConfig), ConfigModule.forFeature(tenantLookupRateLimitConfig)],
  // S9: the panel's lookup of the organization of its subdomain (public, its own limit).
  controllers: [TenantsController],
  providers: [
    // The tenants are the head of the global directory (ADR-0030 §3): their collection lives in the directory database, not among the tenants' data.
    { provide: TENANT_MODEL, useFactory: (directory: Connection) => directory.model<TenantDoc>('Tenant', TenantSchema), inject: [DIRECTORY_CONNECTION] },
    {
      provide: TENANT_REPOSITORY,
      useFactory: (model: Model<TenantDoc>, writer: AggregateWriter) => new MongoTenantRepository(model, writer),
      inject: [TENANT_MODEL, AGGREGATE_WRITER],
    },
    // Built at boot from the validated configuration; whatever creates tenants (the operator API) passes it to `Tenant.create`.
    { provide: RESERVED_TENANT_SLUGS, useFactory: (config: ConfigType<typeof tenancyConfig>) => ReservedTenantSlugs.of(config.reservedSlugs), inject: [tenancyConfig.KEY] },
    {
      provide: EnsureDefaultTenant,
      useFactory: (tenants: TenantRepository, config: ConfigType<typeof tenancyConfig>) => new EnsureDefaultTenant(tenants, config.defaultTenantName),
      inject: [TENANT_REPOSITORY, tenancyConfig.KEY],
    },
    {
      provide: DefaultTenantSeeder,
      useFactory: (ensure: EnsureDefaultTenant, config: ConfigType<typeof tenancyConfig>) => new DefaultTenantSeeder(ensure, config.mode),
      inject: [EnsureDefaultTenant, tenancyConfig.KEY],
    },
    {
      provide: TENANT_LOOKUP_RATE_LIMITER,
      useFactory: (config: ConfigType<typeof tenantLookupRateLimitConfig>, clock: Clock) => new InMemoryRateLimiter(clock, config),
      inject: [tenantLookupRateLimitConfig.KEY, CLOCK],
    },
    TenantLookupAddressGuard,
  ],
  exports: [TENANT_REPOSITORY, RESERVED_TENANT_SLUGS, DefaultTenantSeeder],
})
export class TenancyModule {}
