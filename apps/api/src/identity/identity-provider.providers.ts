import type { Provider } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { Model } from 'mongoose';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { AGGREGATE_WRITER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { DEFAULT_TENANT_ID } from '../shared/infrastructure/tenancy/default-tenant.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { DefaultTenantSeeder } from '../tenancy/infrastructure/default-tenant.seeder.js';
import { SyncEnvironmentIdentityProviders } from './application/sync-environment-identity-providers.js';
import type { AgentIdentityProviderRepository } from './domain/agent-identity-provider.repository.js';
import { AGENT_IDENTITY_PROVIDER_MODEL, AGENT_IDENTITY_PROVIDER_REPOSITORY } from './identity.tokens.js';
import { agentAuthConfig } from './infrastructure/config/agent-auth.config.js';
import { EnvironmentIdentityProvidersSeeder } from './infrastructure/environment-identity-providers.seeder.js';
import { AgentIdentityProviderSchema } from './infrastructure/persistence/agent-identity-provider.schema.js';
import type { AgentIdentityProviderDoc } from './infrastructure/persistence/agent-identity-provider.schema.js';
import { MongoAgentIdentityProviderRepository } from './infrastructure/persistence/mongo-agent-identity-provider.repository.js';

/** The agent identity providers of the organizations (ADR-0046), kept out of the identity module to keep it readable. */
export const IDENTITY_PROVIDER_PROVIDERS: readonly Provider[] = [
  { provide: AGENT_IDENTITY_PROVIDER_MODEL, useFactory: (models: TenantModels) => models.model<AgentIdentityProviderDoc>('AgentIdentityProvider', AgentIdentityProviderSchema), inject: [TENANT_MODELS] },
  {
    provide: AGENT_IDENTITY_PROVIDER_REPOSITORY,
    useFactory: (model: Model<AgentIdentityProviderDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoAgentIdentityProviderRepository(new TenantScopedCollection(model, tenants), writer),
    inject: [AGENT_IDENTITY_PROVIDER_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
  },
  {
    provide: SyncEnvironmentIdentityProviders,
    useFactory: (providers: AgentIdentityProviderRepository, uow: UnitOfWork, contexts: DomainContextFactory) => new SyncEnvironmentIdentityProviders(providers, uow, contexts),
    inject: [AGENT_IDENTITY_PROVIDER_REPOSITORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
  // Single mode (ADR-0046 §10): the providers of `AGENT_IDENTITY_PROVIDERS` are the default tenant's, kept in step at every boot, once the tenant exists.
  {
    provide: EnvironmentIdentityProvidersSeeder,
    useFactory: (config: ConfigType<typeof agentAuthConfig>, sync: SyncEnvironmentIdentityProviders, tenants: TenantContext, defaultTenant: DefaultTenantSeeder) =>
      new EnvironmentIdentityProvidersSeeder(config.providers, sync, tenants, DEFAULT_TENANT_ID, defaultTenant),
    inject: [agentAuthConfig.KEY, SyncEnvironmentIdentityProviders, TENANT_CONTEXT, DefaultTenantSeeder],
  },
];
