import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { customerPublicUrlConfig } from '../config/customer-public-url.config.js';
import { apiPublicUrlConfig } from '../identity/infrastructure/config/api-public-url.config.js';
import { ProductsModule } from '../products/products.module.js';
import type { RateLimiter } from '../shared/application/rate-limiter.js';
import { InMemoryRateLimiter } from '../shared/infrastructure/in-memory-rate-limiter.js';
import { tenancyConfig, TenancyMode } from '../shared/infrastructure/tenancy/tenancy.config.js';
import type { TenancyConfig } from '../shared/infrastructure/tenancy/tenancy.config.js';
import type { Clock } from '../shared/kernel/clock.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK } from '../shared/shared.tokens.js';
import type { TenantRepository } from '../tenancy/domain/tenant.repository.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { TENANT_REPOSITORY } from '../tenancy/tenancy.tokens.js';
import { GetStatusPage } from './application/get-status-page.js';
import type { BulletinReader } from './application/ports/bulletin.reader.js';
import type { StatusPageAppearanceDirectory } from './application/ports/status-page-appearance.js';
import type { StatusPageLinks } from './application/ports/status-page-links.js';
import { BulletinsStoreModule } from './bulletins-store.module.js';
import { BULLETIN_STORE, SERVICE_CATALOG_REPOSITORY, STATUS_PAGE_APPEARANCE, STATUS_PAGE_LINKS, STATUS_PAGE_RATE_LIMITER, STATUS_PAGES_REPOSITORY } from './bulletins.tokens.js';
import type { ServiceCatalogRepository } from './domain/service-catalog.repository.js';
import type { StatusPagesRepository } from './domain/status-pages.repository.js';
import { PublicStatusPagesController } from './infrastructure/http/public-status-pages.controller.js';
import { InstallationStatusPageLinks } from './infrastructure/status-page-links.js';

/** How often one address (IPv6 by /64) opens these pages: a whole office behind one, all of them asking again while something does not work, and no more. */
const STATUS_PAGE_RATE_LIMIT = { limit: 300, windowSeconds: 60, maxKeys: 10_000 };

/** The public status pages of Shirase (ADR-0173 §8): Nest wiring only. A module of its own beside `BulletinsModule`, whose stores it shares. */
@Module({
  imports: [SharedModule, BulletinsStoreModule, ProductsModule, TenancyModule, ConfigModule.forFeature(customerPublicUrlConfig), ConfigModule.forFeature(apiPublicUrlConfig), ConfigModule.forFeature(tenancyConfig)],
  controllers: [PublicStatusPagesController],
  providers: [
    { provide: STATUS_PAGE_RATE_LIMITER, useFactory: (clock: Clock): RateLimiter => new InMemoryRateLimiter(clock, STATUS_PAGE_RATE_LIMIT), inject: [CLOCK] },
    {
      provide: STATUS_PAGE_LINKS,
      useFactory: (customers: ConfigType<typeof customerPublicUrlConfig>, api: ConfigType<typeof apiPublicUrlConfig>, tenancy: TenancyConfig, tenants: TenantRepository): StatusPageLinks =>
        new InstallationStatusPageLinks({ customersUrl: customers.url, apiUrl: api.publicUrl, hosted: tenancy.mode === TenancyMode.HOSTED, tenants }),
      inject: [customerPublicUrlConfig.KEY, apiPublicUrlConfig.KEY, tenancyConfig.KEY, TENANT_REPOSITORY],
    },
    {
      provide: GetStatusPage,
      useFactory: (pages: StatusPagesRepository, catalogs: ServiceCatalogRepository, reader: BulletinReader, appearances: StatusPageAppearanceDirectory, links: StatusPageLinks, clock: Clock) =>
        new GetStatusPage({ pages, catalogs, reader, appearances, links, clock }),
      inject: [STATUS_PAGES_REPOSITORY, SERVICE_CATALOG_REPOSITORY, BULLETIN_STORE, STATUS_PAGE_APPEARANCE, STATUS_PAGE_LINKS, CLOCK],
    },
  ],
})
export class StatusPagesModule {}
