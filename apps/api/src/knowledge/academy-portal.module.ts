import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { academyDomainsOf, academyPublicUrlsConfig } from '../config/academy-public-urls.config.js';
import { customerPublicUrlConfig } from '../config/customer-public-url.config.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { ProductsModule } from '../products/products.module.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import type { RateLimiter } from '../shared/application/rate-limiter.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { EVENT_HANDLER_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { InMemoryRateLimiter } from '../shared/infrastructure/in-memory-rate-limiter.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { ChangeAcademyPortal, GetAcademyPortal } from './application/academy-portal.js';
import type { AcademyPortalDomain } from './application/academy-portal.js';
import { AcademyPortalPolicy } from './application/academy-portal.policy.js';
import { PreviewAcademyPortal, ShowAcademyPortal } from './application/show-academy-portal.js';
import type { AcademyPortalLooks } from './application/ports/academy-portal-looks.js';
import type { AcademyPortalOwners } from './application/ports/academy-portal-owners.js';
import type { ArticleRepository } from './domain/article.repository.js';
import type { CourseRepository } from './domain/course.repository.js';
import type { AcademyPortalRepository } from './domain/academy-portal.repository.js';
import type { KnowledgeSettingsRepository } from './domain/knowledge-settings.repository.js';
import { articleVideoOriginOf, articleVideoStoreConfig } from './infrastructure/article-videos/article-video-store.config.js';
import { academyPortalHeaders } from './infrastructure/http/academy-portal-page.js';
import { AcademyPortalPageController } from './infrastructure/http/academy-portal-page.controller.js';
import { AcademyPortalSignInController } from './infrastructure/http/academy-portal-sign-in.controller.js';
import { AcademyPortalsController } from './infrastructure/http/academy-portals.controller.js';
import { ProductGroupDeletedHandler } from './infrastructure/messaging/product-group-deleted.handler.js';
import { KnowledgeStoreModule } from './knowledge-store.module.js';
import { ACADEMY_PORTAL_DOMAINS, ACADEMY_PORTAL_LOOKS, ACADEMY_PORTAL_OWNERS, ACADEMY_PORTAL_PAGE_HEADERS, ACADEMY_PORTAL_RATE_LIMITER, ACADEMY_PORTAL_REPOSITORY, ARTICLE_REPOSITORY, COURSE_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY } from './knowledge.tokens.js';

/** What one address may ask of the portals in a minute. An office shares one, and each person in it asks for a token every 5 minutes. */
const ACADEMY_PORTAL_RATE_LIMIT = { limit: 300, windowSeconds: 60, maxKeys: 10_000 };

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
  imports: [SharedModule, EventingModule, KnowledgeStoreModule, ProductsModule, ContactsModule, IdentityModule, ...[customerPublicUrlConfig, academyPublicUrlsConfig, articleVideoStoreConfig].map((config) => ConfigModule.forFeature(config))],
  controllers: [AcademyPortalsController, AcademyPortalPageController, AcademyPortalSignInController],
  providers: [
    { provide: ACADEMY_PORTAL_RATE_LIMITER, useFactory: (clock: Clock): RateLimiter => new InMemoryRateLimiter(clock, ACADEMY_PORTAL_RATE_LIMIT), inject: [CLOCK] },
    { provide: AcademyPortalPolicy, useFactory: () => new AcademyPortalPolicy() },
    {
      provide: ACADEMY_PORTAL_DOMAINS,
      useFactory: (customers: ConfigType<typeof customerPublicUrlConfig>, academy: ConfigType<typeof academyPublicUrlsConfig>): readonly AcademyPortalDomain[] => academyDomainsOf(customers, academy),
      inject: [customerPublicUrlConfig.KEY, academyPublicUrlsConfig.KEY],
    },
    {
      provide: GetAcademyPortal,
      useFactory: (portals: AcademyPortalRepository, settings: KnowledgeSettingsRepository, owners: AcademyPortalOwners, looks: AcademyPortalLooks, policy: AcademyPortalPolicy, domains: readonly AcademyPortalDomain[]) =>
        new GetAcademyPortal({ portals, settings, owners, looks, policy, domains }),
      inject: [ACADEMY_PORTAL_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY, ACADEMY_PORTAL_OWNERS, ACADEMY_PORTAL_LOOKS, AcademyPortalPolicy, ACADEMY_PORTAL_DOMAINS],
    },
    {
      provide: ChangeAcademyPortal,
      useFactory: (portals: AcademyPortalRepository, owners: AcademyPortalOwners, policy: AcademyPortalPolicy, domains: readonly AcademyPortalDomain[], contexts: DomainContextFactory) =>
        new ChangeAcademyPortal({ portals, owners, policy, domains, contexts }),
      inject: [ACADEMY_PORTAL_REPOSITORY, ACADEMY_PORTAL_OWNERS, AcademyPortalPolicy, ACADEMY_PORTAL_DOMAINS, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: ShowAcademyPortal,
      useFactory: (portals: AcademyPortalRepository, settings: KnowledgeSettingsRepository, owners: AcademyPortalOwners, looks: AcademyPortalLooks, courses: CourseRepository, articles: ArticleRepository, domains: readonly AcademyPortalDomain[]) =>
        new ShowAcademyPortal({ portals, settings, owners, looks, courses, articles, domains }),
      inject: [ACADEMY_PORTAL_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY, ACADEMY_PORTAL_OWNERS, ACADEMY_PORTAL_LOOKS, COURSE_REPOSITORY, ARTICLE_REPOSITORY, ACADEMY_PORTAL_DOMAINS],
    },
    {
      provide: PreviewAcademyPortal,
      useFactory: (portals: AcademyPortalRepository, settings: KnowledgeSettingsRepository, owners: AcademyPortalOwners, looks: AcademyPortalLooks, courses: CourseRepository, articles: ArticleRepository, policy: AcademyPortalPolicy) =>
        new PreviewAcademyPortal({ portals, settings, owners, looks, courses, articles, policy }),
      inject: [ACADEMY_PORTAL_REPOSITORY, KNOWLEDGE_SETTINGS_REPOSITORY, ACADEMY_PORTAL_OWNERS, ACADEMY_PORTAL_LOOKS, COURSE_REPOSITORY, ARTICLE_REPOSITORY, AcademyPortalPolicy],
    },
    { provide: ACADEMY_PORTAL_PAGE_HEADERS, useFactory: (videos: ConfigType<typeof articleVideoStoreConfig>) => academyPortalHeaders(articleVideoOriginOf(videos)), inject: [articleVideoStoreConfig.KEY] },
    AcademyPortalHandlerRegistration,
  ],
})
export class AcademyPortalModule {}
