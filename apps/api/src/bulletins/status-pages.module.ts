import { Module } from '@nestjs/common';
import type { FactoryProvider, Type } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { customerPublicUrlConfig } from '../config/customer-public-url.config.js';
import { statusPublicUrlsConfig } from '../config/status-public-urls.config.js';
import { IdentityModule } from '../identity/identity.module.js';
import { apiPublicUrlConfig } from '../identity/infrastructure/config/api-public-url.config.js';
import { ProductsModule } from '../products/products.module.js';
import type { RateLimiter } from '../shared/application/rate-limiter.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { InMemoryRateLimiter } from '../shared/infrastructure/in-memory-rate-limiter.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { tenancyConfig, TenancyMode } from '../shared/infrastructure/tenancy/tenancy.config.js';
import type { TenancyConfig } from '../shared/infrastructure/tenancy/tenancy.config.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import type { TenantRepository } from '../tenancy/domain/tenant.repository.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { TENANT_REPOSITORY } from '../tenancy/tenancy.tokens.js';
import { GetStatusPage } from './application/get-status-page.js';
import type { BulletinReader } from './application/ports/bulletin.reader.js';
import type { MonitoringConnectionReader } from './application/ports/monitoring-connection.reader.js';
import type { StatusPageAppearanceDirectory } from './application/ports/status-page-appearance.js';
import type { StatusPageLinks } from './application/ports/status-page-links.js';
import { ServiceCatalogPolicy } from './application/service-catalog.policy.js';
import { ChangeStatusPageAddress, ConfigureStatusPages, SwitchStatusPage } from './application/status-pages-administration.js';
import type { StatusPagesAdministrationDeps } from './application/status-pages-administration.js';
import { GetStatusPages, PreviewStatusPage } from './application/status-pages-reading.js';
import type { StatusPagesReadingDeps } from './application/status-pages-reading.js';
import { BulletinsStoreModule } from './bulletins-store.module.js';
import { BULLETIN_STORE, MONITORING_CONNECTION_STORE, SERVICE_CATALOG_REPOSITORY, STATUS_PAGE_APPEARANCE, STATUS_PAGE_LINKS, STATUS_PAGE_RATE_LIMITER, STATUS_PAGES_DEPS, STATUS_PAGES_REPOSITORY } from './bulletins.tokens.js';
import type { ServiceCatalogRepository } from './domain/service-catalog.repository.js';
import type { StatusPagesRepository } from './domain/status-pages.repository.js';
import { PublicStatusPagesController } from './infrastructure/http/public-status-pages.controller.js';
import { StatusPagesController } from './infrastructure/http/status-pages.controller.js';
import { InstallationStatusPageLinks } from './infrastructure/status-page-links.js';

/** How often one address (IPv6 by /64) opens these pages: a whole office behind one, all of them asking again while something does not work, and no more. */
const STATUS_PAGE_RATE_LIMIT = { limit: 300, windowSeconds: 60, maxKeys: 10_000 };

type StatusPagesDeps = StatusPagesReadingDeps & StatusPagesAdministrationDeps;
const useCase = <T>(type: Type<T> & (new (deps: StatusPagesDeps) => T)): FactoryProvider<T> => ({ provide: type, useFactory: (deps: StatusPagesDeps) => new type(deps), inject: [STATUS_PAGES_DEPS] });

/** The public status pages of Shirase (ADR-0173 §8): Nest wiring only. A module of its own beside `BulletinsModule`, whose stores it shares. */
@Module({
  imports: [SharedModule, MongoModule, BulletinsStoreModule, ProductsModule, IdentityModule, TenancyModule, ...[customerPublicUrlConfig, statusPublicUrlsConfig, apiPublicUrlConfig, tenancyConfig].map((config) => ConfigModule.forFeature(config))],
  controllers: [PublicStatusPagesController, StatusPagesController],
  providers: [
    { provide: STATUS_PAGE_RATE_LIMITER, useFactory: (clock: Clock): RateLimiter => new InMemoryRateLimiter(clock, STATUS_PAGE_RATE_LIMIT), inject: [CLOCK] },
    {
      provide: STATUS_PAGE_LINKS,
      useFactory: (customers: ConfigType<typeof customerPublicUrlConfig>, status: ConfigType<typeof statusPublicUrlsConfig>, api: ConfigType<typeof apiPublicUrlConfig>, tenancy: TenancyConfig, tenants: TenantRepository): StatusPageLinks =>
        new InstallationStatusPageLinks({ customersUrl: customers.url, apiUrl: api.publicUrl, domains: status.domains, hosted: tenancy.mode === TenancyMode.HOSTED, tenants }),
      inject: [customerPublicUrlConfig.KEY, statusPublicUrlsConfig.KEY, apiPublicUrlConfig.KEY, tenancyConfig.KEY, TENANT_REPOSITORY],
    },
    {
      provide: STATUS_PAGES_DEPS,
      useFactory: (
        pages: StatusPagesRepository,
        catalogs: ServiceCatalogRepository,
        reader: BulletinReader,
        connections: MonitoringConnectionReader,
        appearances: StatusPageAppearanceDirectory,
        links: StatusPageLinks,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
        clock: Clock,
      ): StatusPagesDeps => ({ pages, catalogs, reader, connections, appearances, links, policy: new ServiceCatalogPolicy(), unitOfWork, contexts, clock }),
      inject: [STATUS_PAGES_REPOSITORY, SERVICE_CATALOG_REPOSITORY, BULLETIN_STORE, MONITORING_CONNECTION_STORE, STATUS_PAGE_APPEARANCE, STATUS_PAGE_LINKS, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, CLOCK],
    },
    ...[GetStatusPage, GetStatusPages, PreviewStatusPage, SwitchStatusPage, ChangeStatusPageAddress, ConfigureStatusPages].map((type) => useCase<unknown>(type)),
  ],
})
export class StatusPagesModule {}
