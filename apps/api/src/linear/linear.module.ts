import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { linearEventSchemas } from '@tasuke/contracts';
import { IdentityModule } from '../identity/identity.module.js';
import type { ProductRepository } from '../products/domain/product.repository.js';
import type { StatusCatalogRepository } from '../products/domain/status-catalog.repository.js';
import { ProductsModule } from '../products/products.module.js';
import { PRODUCT_REPOSITORY, STATUS_CATALOG_REPOSITORY } from '../products/products.tokens.js';
import type { SecretSealer } from '../shared/application/secret-sealer.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { AGGREGATE_WRITER, EVENT_SCHEMA_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import type { EventSchemaRegistry } from '../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { SecretSealingModule } from '../shared/infrastructure/secrets/secret-sealing.module.js';
import { SECRET_SEALER } from '../shared/infrastructure/secrets/secrets.tokens.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { RefreshingLinearAccessTokens } from './application/linear-access-tokens.js';
import type { LinearAccessTokens } from './application/linear-access-tokens.js';
import { ListLinearProjects, ListLinearTeams, ListLinearWorkflowStates } from './application/linear-lookups.js';
import type { LinearLookupsDeps } from './application/linear-lookups.js';
import { ConfigureLinearProductLink, GetLinearProductLink, UnlinkProductFromLinear } from './application/linear-product-link.js';
import type { LinearProductLinkDeps } from './application/linear-product-link.js';
import type { LinearDirectory } from './application/ports/linear-directory.js';
import type { LinearProductLinkRepository } from './domain/linear-product-link.repository.js';
import { CompleteLinearConnection, DisconnectLinear, GetLinearConnection, StartLinearConnection } from './application/linear-connection.js';
import type { LinearConnectionDeps } from './application/linear-connection.js';
import type { LinearConnectionAttemptStore } from './application/ports/linear-connection-attempts.js';
import type { LinearAuthorizer } from './application/ports/linear-oauth.js';
import type { LinearConnectionRepository } from './domain/linear-connection.repository.js';
import { CryptoLinearSecrets } from './infrastructure/crypto-linear-secrets.js';
import { LinearConnectionController } from './infrastructure/http/linear-connection.controller.js';
import { LinearLookupsController } from './infrastructure/http/linear-lookups.controller.js';
import { LinearProductLinkController } from './infrastructure/http/linear-product-link.controller.js';
import { LinearProductLinkSchema } from './infrastructure/persistence/linear-product-link.schema.js';
import type { LinearProductLinkDoc } from './infrastructure/persistence/linear-product-link.schema.js';
import { MongoLinearProductLinkRepository } from './infrastructure/persistence/mongo-linear-product-link.repository.js';
import { ProductsLinearCatalog } from './infrastructure/products-linear-catalog.js';
import { LinearGraphqlDirectory } from './infrastructure/linear-graphql.directory.js';
import { linearConfig } from './infrastructure/linear.config.js';
import { LinearOAuthClient } from './infrastructure/linear-oauth.client.js';
import { LinearConnectionSchema } from './infrastructure/persistence/linear-connection.schema.js';
import type { LinearConnectionDoc } from './infrastructure/persistence/linear-connection.schema.js';
import { LinearConnectionAttemptSchema, MongoLinearConnectionAttemptStore } from './infrastructure/persistence/mongo-linear-connection-attempt.store.js';
import type { LinearConnectionAttemptDoc } from './infrastructure/persistence/mongo-linear-connection-attempt.store.js';
import { MongoLinearConnectionRepository } from './infrastructure/persistence/mongo-linear-connection.repository.js';
import { LINEAR_ACCESS_TOKENS, LINEAR_AUTHORIZER, LINEAR_CONNECTION_ATTEMPTS, LINEAR_CONNECTION_DEPS, LINEAR_CONNECTION_REPOSITORY, LINEAR_DIRECTORY, LINEAR_LOOKUPS_DEPS, LINEAR_PRODUCT_LINK_DEPS, LINEAR_PRODUCT_LINK_REPOSITORY } from './linear.tokens.js';

/** Registers the payload contract of every Linear event before the dispatcher starts (ADR-0021). */
@Injectable()
class LinearEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(linearEventSchemas)) this.schemas.register(type, schema);
  }
}

/**
 * The Linear integration (ADR-0124), its first part (§1): the organization connects one Linear workspace through OAuth, Tasuke being the client of the
 * installation's Linear app (`LINEAR_OAUTH_*`, `linear.config.ts`). Without the app the routes answer `LINEAR_NOT_CONFIGURED`. The tokens are sealed and
 * server-only; `LINEAR_ACCESS_TOKENS` hands a valid access token to the later sync tasks, `LINEAR_DIRECTORY` reads the workspace's teams, projects and
 * workflow states (§6), and `LINEAR_PRODUCT_LINK_REPOSITORY` holds each product's link (§1, §3, §4, §6).
 */
@Module({
  imports: [MongoModule, EventingModule, SharedModule, SecretSealingModule, IdentityModule, ProductsModule, ConfigModule.forFeature(linearConfig)],
  controllers: [LinearConnectionController, LinearLookupsController, LinearProductLinkController],
  providers: [
    LinearEventRegistration,
    {
      provide: LINEAR_CONNECTION_REPOSITORY,
      useFactory: (models: TenantModels, tenants: TenantContext, writer: AggregateWriter) =>
        new MongoLinearConnectionRepository(new TenantScopedCollection(models.model<LinearConnectionDoc>('LinearConnection', LinearConnectionSchema), tenants), writer),
      inject: [TENANT_MODELS, TENANT_CONTEXT, AGGREGATE_WRITER],
    },
    {
      provide: LINEAR_CONNECTION_ATTEMPTS,
      useFactory: (models: TenantModels, tenants: TenantContext) => new MongoLinearConnectionAttemptStore(new TenantScopedCollection(models.model<LinearConnectionAttemptDoc>('LinearConnectionAttempt', LinearConnectionAttemptSchema), tenants)),
      inject: [TENANT_MODELS, TENANT_CONTEXT],
    },
    { provide: LINEAR_AUTHORIZER, useFactory: (config: ConfigType<typeof linearConfig>) => new LinearOAuthClient(config), inject: [linearConfig.KEY] },
    {
      provide: LINEAR_CONNECTION_DEPS,
      useFactory: (
        connections: LinearConnectionRepository,
        attempts: LinearConnectionAttemptStore,
        authorizer: LinearAuthorizer,
        sealer: SecretSealer,
        clock: Clock,
        contexts: DomainContextFactory,
        unitOfWork: UnitOfWork,
      ): LinearConnectionDeps => ({ connections, attempts, authorizer, sealer, secrets: new CryptoLinearSecrets(), clock, contexts, unitOfWork, logger: new NestAppLogger('LinearConnection') }),
      inject: [LINEAR_CONNECTION_REPOSITORY, LINEAR_CONNECTION_ATTEMPTS, LINEAR_AUTHORIZER, SECRET_SEALER, CLOCK, DOMAIN_CONTEXT_FACTORY, UNIT_OF_WORK],
    },
    { provide: StartLinearConnection, useFactory: (deps: LinearConnectionDeps) => new StartLinearConnection(deps), inject: [LINEAR_CONNECTION_DEPS] },
    { provide: CompleteLinearConnection, useFactory: (deps: LinearConnectionDeps) => new CompleteLinearConnection(deps), inject: [LINEAR_CONNECTION_DEPS] },
    { provide: DisconnectLinear, useFactory: (deps: LinearConnectionDeps) => new DisconnectLinear(deps), inject: [LINEAR_CONNECTION_DEPS] },
    { provide: GetLinearConnection, useFactory: (deps: LinearConnectionDeps) => new GetLinearConnection(deps), inject: [LINEAR_CONNECTION_DEPS] },
    {
      provide: LINEAR_ACCESS_TOKENS,
      useFactory: (deps: LinearConnectionDeps) => new RefreshingLinearAccessTokens({ ...deps, logger: new NestAppLogger(RefreshingLinearAccessTokens.name) }),
      inject: [LINEAR_CONNECTION_DEPS],
    },
    { provide: LINEAR_DIRECTORY, useFactory: (config: ConfigType<typeof linearConfig>) => new LinearGraphqlDirectory(config), inject: [linearConfig.KEY] },
    {
      provide: LINEAR_LOOKUPS_DEPS,
      useFactory: (accessTokens: LinearAccessTokens, directory: LinearDirectory, clock: Clock): LinearLookupsDeps => ({ accessTokens, directory, clock }),
      inject: [LINEAR_ACCESS_TOKENS, LINEAR_DIRECTORY, CLOCK],
    },
    { provide: ListLinearTeams, useFactory: (deps: LinearLookupsDeps) => new ListLinearTeams(deps), inject: [LINEAR_LOOKUPS_DEPS] },
    { provide: ListLinearProjects, useFactory: (deps: LinearLookupsDeps) => new ListLinearProjects(deps), inject: [LINEAR_LOOKUPS_DEPS] },
    { provide: ListLinearWorkflowStates, useFactory: (deps: LinearLookupsDeps) => new ListLinearWorkflowStates(deps), inject: [LINEAR_LOOKUPS_DEPS] },
    {
      provide: LINEAR_PRODUCT_LINK_REPOSITORY,
      useFactory: (models: TenantModels, tenants: TenantContext, writer: AggregateWriter) =>
        new MongoLinearProductLinkRepository(new TenantScopedCollection(models.model<LinearProductLinkDoc>('LinearProductLink', LinearProductLinkSchema), tenants), writer),
      inject: [TENANT_MODELS, TENANT_CONTEXT, AGGREGATE_WRITER],
    },
    {
      provide: LINEAR_PRODUCT_LINK_DEPS,
      useFactory: (
        links: LinearProductLinkRepository,
        connections: LinearConnectionRepository,
        products: ProductRepository,
        catalogs: StatusCatalogRepository,
        accessTokens: LinearAccessTokens,
        directory: LinearDirectory,
        clock: Clock,
        contexts: DomainContextFactory,
        unitOfWork: UnitOfWork,
      ): LinearProductLinkDeps => ({ links, connections, catalog: new ProductsLinearCatalog(products, catalogs), accessTokens, directory, clock, contexts, unitOfWork }),
      inject: [LINEAR_PRODUCT_LINK_REPOSITORY, LINEAR_CONNECTION_REPOSITORY, PRODUCT_REPOSITORY, STATUS_CATALOG_REPOSITORY, LINEAR_ACCESS_TOKENS, LINEAR_DIRECTORY, CLOCK, DOMAIN_CONTEXT_FACTORY, UNIT_OF_WORK],
    },
    { provide: GetLinearProductLink, useFactory: (deps: LinearProductLinkDeps) => new GetLinearProductLink(deps), inject: [LINEAR_PRODUCT_LINK_DEPS] },
    { provide: ConfigureLinearProductLink, useFactory: (deps: LinearProductLinkDeps) => new ConfigureLinearProductLink(deps), inject: [LINEAR_PRODUCT_LINK_DEPS] },
    { provide: UnlinkProductFromLinear, useFactory: (deps: LinearProductLinkDeps) => new UnlinkProductFromLinear(deps), inject: [LINEAR_PRODUCT_LINK_DEPS] },
  ],
  exports: [LINEAR_ACCESS_TOKENS, LINEAR_DIRECTORY, LINEAR_PRODUCT_LINK_REPOSITORY],
})
export class LinearModule {}
