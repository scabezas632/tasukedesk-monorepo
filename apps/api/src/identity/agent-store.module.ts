import { Module } from '@nestjs/common';
import type { Connection, Model } from 'mongoose';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { AGGREGATE_WRITER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { MONGO_CONNECTION } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { AGENT_PRODUCT_ACCESS } from '../products/products.tokens.js';
import type { AgentRepository } from './domain/agent.repository.js';
import { AGENT_MODEL, AGENT_REPOSITORY } from './identity.tokens.js';
import { AgentProductAccess } from './infrastructure/agent-product-access.query.js';
import { AgentSchema, PlatformAdminGuardSchema } from './infrastructure/persistence/agent.schema.js';
import type { AgentDoc, PlatformAdminGuardDoc } from './infrastructure/persistence/agent.schema.js';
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
      // Both collections through the tenant chokepoint (ADR-0030); the sentinel of the platform admin set lives on the same connection.
      useFactory: (model: Model<AgentDoc>, writer: AggregateWriter, tenants: TenantContext) =>
        new MongoAgentRepository(
          new TenantScopedCollection(model, tenants),
          new TenantScopedCollection(model.db.model<PlatformAdminGuardDoc>('PlatformAdminGuard', PlatformAdminGuardSchema), tenants),
          writer,
        ),
      inject: [AGENT_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    // Implements the products context's `AgentProductAccessQuery` (ADR-0017: team members hold at least AGENT in the product).
    { provide: AGENT_PRODUCT_ACCESS, useFactory: (agents: AgentRepository) => new AgentProductAccess(agents), inject: [AGENT_REPOSITORY] },
  ],
  exports: [AGENT_MODEL, AGENT_REPOSITORY, AGENT_PRODUCT_ACCESS],
})
export class AgentStoreModule {}
