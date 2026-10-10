import { Module } from '@nestjs/common';
import { DefaultDomainContextFactory } from './kernel/domain-context.js';
import type { Clock } from './kernel/clock.js';
import type { IdGenerator } from './kernel/id-generator.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY, ID_GENERATOR } from './shared.tokens.js';
import { SystemClock } from './infrastructure/system-clock.js';
import { UuidV7IdGenerator } from './infrastructure/uuid-v7-id-generator.js';
import { TenantCheckedDomainContextFactory } from './infrastructure/tenancy/tenant-checked-domain-context.factory.js';
import type { TenantContext } from './infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from './infrastructure/tenancy/tenancy.tokens.js';

/** Clock, id generator and the domain context factory built from them. Tests override CLOCK and ID_GENERATOR. */
@Module({
  providers: [
    { provide: CLOCK, useClass: SystemClock },
    { provide: ID_GENERATOR, useClass: UuidV7IdGenerator },
    {
      provide: DOMAIN_CONTEXT_FACTORY,
      // ADR-0030, tenant before product: an actor of another tenant than the work in progress is refused before any policy runs.
      useFactory: (clock: Clock, ids: IdGenerator, tenants: TenantContext) => new TenantCheckedDomainContextFactory(new DefaultDomainContextFactory(clock, ids), tenants),
      inject: [CLOCK, ID_GENERATOR, TENANT_CONTEXT],
    },
  ],
  exports: [CLOCK, ID_GENERATOR, DOMAIN_CONTEXT_FACTORY],
})
export class SharedModule {}
