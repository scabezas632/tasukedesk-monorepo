import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import type { Connection } from 'mongoose';
import { ReservedTenantSlugs } from '../../../tenancy/domain/tenant.js';
import { MongoModule } from '../persistence/mongo.module.js';
import type { MongoTransactionRunner } from '../persistence/mongo-transaction-runner.js';
import { DIRECTORY_CONNECTION, MONGO_CONNECTION, TENANT_MODELS, UNIT_OF_WORK } from '../persistence/persistence.tokens.js';
import { TenantModels } from '../persistence/tenant-models.js';
import { TENANT_CONTEXT } from '../tenancy/tenancy.tokens.js';
import type { TenantContext } from '../tenancy/tenant-context.js';
import { TenantResolver } from '../tenancy/tenant-resolver.js';
import { OrganizationsBySlug } from '../tenancy/organizations-by-slug.js';
import { tenancyConfig } from '../tenancy/tenancy.config.js';
import { directoryModelsOf } from './directory.schema.js';
import { GLOBAL_DIRECTORY, ORGANIZATIONS_BY_SLUG, TENANT_RESOLVER } from './directory.tokens.js';
import type { GlobalDirectory } from './global-directory.js';
import { MongoGlobalDirectory } from './mongo-global-directory.js';

/**
 * The global directory (ADR-0030 §3): which tenant owns each key that is unique in the installation, in a database of its own. Global, like the
 * `TenantContext`: the guards of every context resolve through it, and the repositories of products, API keys and agents write their entries with it. It
 * also wires `TenantModels`, the models of the tenants' data in the location the directory keeps for each tenant.
 */
@Global()
@Module({
  imports: [MongoModule, ConfigModule.forFeature(tenancyConfig)],
  providers: [
    {
      provide: GLOBAL_DIRECTORY,
      useFactory: (directory: Connection, tenants: TenantContext): GlobalDirectory => new MongoGlobalDirectory(directoryModelsOf(directory), directory, tenants),
      inject: [DIRECTORY_CONNECTION, TENANT_CONTEXT],
    },
    // Where each tenant's data lives is kept by the directory (ADR-0030 §2), so the registry of the tenants' models is wired here, global like it.
    {
      provide: TENANT_MODELS,
      useFactory: (shared: Connection, directory: Connection, tenants: TenantContext, locations: GlobalDirectory, unitOfWork: MongoTransactionRunner) =>
        new TenantModels(shared, directory, tenants, locations, unitOfWork),
      inject: [MONGO_CONNECTION, DIRECTORY_CONNECTION, TENANT_CONTEXT, GLOBAL_DIRECTORY, UNIT_OF_WORK],
    },
    { provide: TENANT_RESOLVER, useFactory: (tenants: TenantContext, directory: GlobalDirectory) => new TenantResolver(tenants, directory), inject: [TENANT_CONTEXT, GLOBAL_DIRECTORY] },
    // S9: the reserved subdomains are the tenancy context's rule (built-in list plus `TENANT_RESERVED_SLUGS`), applied to every slug a sign-in or the panel names.
    {
      provide: ORGANIZATIONS_BY_SLUG,
      useFactory: (tenants: TenantContext, directory: GlobalDirectory, config: ConfigType<typeof tenancyConfig>) => new OrganizationsBySlug(tenants, directory, ReservedTenantSlugs.of(config.reservedSlugs)),
      inject: [TENANT_CONTEXT, GLOBAL_DIRECTORY, tenancyConfig.KEY],
    },
  ],
  exports: [GLOBAL_DIRECTORY, TENANT_RESOLVER, TENANT_MODELS, ORGANIZATIONS_BY_SLUG],
})
export class DirectoryModule {}
