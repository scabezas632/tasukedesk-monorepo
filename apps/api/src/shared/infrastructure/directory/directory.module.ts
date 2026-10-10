import { Global, Module } from '@nestjs/common';
import type { Connection } from 'mongoose';
import { MongoModule } from '../persistence/mongo.module.js';
import { DIRECTORY_CONNECTION } from '../persistence/persistence.tokens.js';
import { TENANT_CONTEXT } from '../tenancy/tenancy.tokens.js';
import type { TenantContext } from '../tenancy/tenant-context.js';
import { TenantResolver } from '../tenancy/tenant-resolver.js';
import { directoryModelsOf } from './directory.schema.js';
import { GLOBAL_DIRECTORY, TENANT_RESOLVER } from './directory.tokens.js';
import type { GlobalDirectory } from './global-directory.js';
import { MongoGlobalDirectory } from './mongo-global-directory.js';

/**
 * The global directory (ADR-0030 §3): which tenant owns each key that is unique in the installation, in a database of its own. Global, like the
 * `TenantContext`: the guards of every context resolve through it, and the repositories of products, API keys and agents write their entries with it.
 */
@Global()
@Module({
  imports: [MongoModule],
  providers: [
    {
      provide: GLOBAL_DIRECTORY,
      useFactory: (directory: Connection, tenants: TenantContext): GlobalDirectory => new MongoGlobalDirectory(directoryModelsOf(directory), directory, tenants),
      inject: [DIRECTORY_CONNECTION, TENANT_CONTEXT],
    },
    { provide: TENANT_RESOLVER, useFactory: (tenants: TenantContext, directory: GlobalDirectory) => new TenantResolver(tenants, directory), inject: [TENANT_CONTEXT, GLOBAL_DIRECTORY] },
  ],
  exports: [GLOBAL_DIRECTORY, TENANT_RESOLVER],
})
export class DirectoryModule {}
