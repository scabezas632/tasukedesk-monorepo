import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { academyDomainsOf, academyPublicUrlsConfig } from '../config/academy-public-urls.config.js';
import { customerPublicUrlConfig } from '../config/customer-public-url.config.js';
import { IdentityModule } from '../identity/identity.module.js';
import { ProductsModule } from '../products/products.module.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { EVENT_HANDLER_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { ChangeAcademyPortal, GetAcademyPortal } from './application/academy-portal.js';
import type { AcademyPortalDomain } from './application/academy-portal.js';
import { AcademyPortalPolicy } from './application/academy-portal.policy.js';
import type { AcademyPortalOwners } from './application/ports/academy-portal-owners.js';
import type { AcademyPortalRepository } from './domain/academy-portal.repository.js';
import type { KnowledgeSettingsRepository } from './domain/knowledge-settings.repository.js';
import { AcademyPortalsController } from './infrastructure/http/academy-portals.controller.js';
import { ProductGroupDeletedHandler } from './infrastructure/messaging/product-group-deleted.handler.js';
import { KnowledgeStoreModule } from './knowledge-store.module.js';
import { ACADEMY_PORTAL_DOMAINS, ACADEMY_PORTAL_OWNERS, ACADEMY_PORTAL_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY } from './knowledge.tokens.js';

/** The portal of a group goes with it. */
@Injectable()
class AcademyPortalHandlerRegistration implements OnModuleInit {
  constructor(
    @Inject(EVENT_HANDLER_REGISTRY) private readonly registry: EventHandlerRegistry,
    @Inject(ACADEMY_PORTAL_REPOSITORY) private readonly portals: AcademyPortalRepository,
  ) {}

  onModuleInit(): void {
    this.registry.register(new ProductGroupDeletedHandler(this.portals));
  }
}

/** The portal of the academy (ADR-0176): Nest wiring only. A module of its own beside `KnowledgeModule`, whose stores it shares. */
@Module({
  imports: [SharedModule, EventingModule, KnowledgeStoreModule, ProductsModule, IdentityModule, ...[customerPublicUrlConfig, academyPublicUrlsConfig].map((config) => ConfigModule.forFeature(config))],
  controllers: [AcademyPortalsController],
  providers: [
    { provide: AcademyPortalPolicy, useFactory: () => new AcademyPortalPolicy() },
    {
      provide: ACADEMY_PORTAL_DOMAINS,
      useFactory: (customers: ConfigType<typeof customerPublicUrlConfig>, academy: ConfigType<typeof academyPublicUrlsConfig>): readonly AcademyPortalDomain[] => academyDomainsOf(customers, academy),
      inject: [customerPublicUrlConfig.KEY, academyPublicUrlsConfig.KEY],
    },
    {
      provide: GetAcademyPortal,
      useFactory: (portals: AcademyPortalRepository, settings: KnowledgeSettingsRepository, owners: AcademyPortalOwners, policy: AcademyPortalPolicy, domains: readonly AcademyPortalDomain[]) =>
        new GetAcademyPortal({ portals, settings, owners, policy, domains }),
      inject: [ACADEMY_PORTAL_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY, ACADEMY_PORTAL_OWNERS, AcademyPortalPolicy, ACADEMY_PORTAL_DOMAINS],
    },
    {
      provide: ChangeAcademyPortal,
      useFactory: (portals: AcademyPortalRepository, owners: AcademyPortalOwners, policy: AcademyPortalPolicy, domains: readonly AcademyPortalDomain[], contexts: DomainContextFactory) =>
        new ChangeAcademyPortal({ portals, owners, policy, domains, contexts }),
      inject: [ACADEMY_PORTAL_REPOSITORY, ACADEMY_PORTAL_OWNERS, AcademyPortalPolicy, ACADEMY_PORTAL_DOMAINS, DOMAIN_CONTEXT_FACTORY],
    },
    AcademyPortalHandlerRegistration,
  ],
})
export class AcademyPortalModule {}
