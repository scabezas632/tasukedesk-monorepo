import { Module } from '@nestjs/common';
import type { Connection, Model } from 'mongoose';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { AGGREGATE_WRITER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { MONGO_CONNECTION } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import { GLOBAL_DIRECTORY } from '../shared/infrastructure/directory/directory.tokens.js';
import type { GlobalDirectory } from '../shared/infrastructure/directory/global-directory.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { AGENT_PRODUCT_ACCESS, PRODUCT_OWNER_GRANT } from '../products/products.tokens.js';
import type { AgentRepository } from './domain/agent.repository.js';
import { AGENT_MODEL, AGENT_REPOSITORY } from './identity.tokens.js';
import { AgentProductAccess } from './infrastructure/agent-product-access.query.js';
import { AgentProductOwnerGrant } from './infrastructure/agent-product-owner-grant.js';
import { AgentSchema, tenantAdminGuardModel } from './infrastructure/persistence/agent.schema.js';
import type { AgentDoc } from './infrastructure/persistence/agent.schema.js';
import { MongoAgentRepository } from './infrastructure/persistence/mongo-agent.repository.js';

/**
 * The agents store of the identity context and what other contexts may ask of it. It is a module of its own so that the
 * products context can import it without importing `IdentityModule` (which imports products, for team membership and
 * product existence): the two contexts depend on each other through ports, and their modules must not form a cycle.
 * `IdentityModule` imports and re-exports it, so nothing else changes for the modules that use the identity guards.
 */
@Module({
  imports: [MongoModule, EventingModule],
  providers: [
    { provide: AGENT_MODEL, useFactory: (connection: Connection) => connection.model<AgentDoc>('Agent', AgentSchema), inject: [MONGO_CONNECTION] },
    {
      provide: AGENT_REPOSITORY,
      // Both collections through the tenant chokepoint (ADR-0030); the sentinel of the tenant admin set lives on the same connection.
      // The agent and its identities in the global directory (ADR-0030 §3), written in one unit of work.
      useFactory: (model: Model<AgentDoc>, writer: AggregateWriter, tenants: TenantContext, directory: GlobalDirectory) =>
        new MongoAgentRepository(
          new TenantScopedCollection(model, tenants),
          new TenantScopedCollection(tenantAdminGuardModel(model.db), tenants),
          writer,
          directory,
        ),
      inject: [AGENT_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT, GLOBAL_DIRECTORY],
    },
    // Implements the products context's `AgentProductAccessQuery` (ADR-0017: team members hold at least AGENT in the product).
    { provide: AGENT_PRODUCT_ACCESS, useFactory: (agents: AgentRepository) => new AgentProductAccess(agents), inject: [AGENT_REPOSITORY] },
    // Implements the products context's `ProductOwnerGrant` (ADR-0030: the creator of a product becomes its PRODUCT_ADMIN).
    { provide: PRODUCT_OWNER_GRANT, useFactory: (agents: AgentRepository) => new AgentProductOwnerGrant(agents), inject: [AGENT_REPOSITORY] },
  ],
  exports: [AGENT_MODEL, AGENT_REPOSITORY, AGENT_PRODUCT_ACCESS, PRODUCT_OWNER_GRANT],
})
export class AgentStoreModule {}
