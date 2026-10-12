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
import { tenancyConfig, TenancyMode } from '../shared/infrastructure/tenancy/tenancy.config.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { DefaultTenantSeeder } from '../tenancy/infrastructure/default-tenant.seeder.js';
import { SyncEnvironmentIdentityProviders } from './application/sync-environment-identity-providers.js';
import { CreateIdentityProvider } from './application/create-identity-provider.js';
import { DeleteIdentityProvider } from './application/delete-identity-provider.js';
import { IdentityProviderAdministrationPolicy } from './application/identity-provider-administration.policy.js';
import { ListIdentityProviders } from './application/list-identity-providers.js';
import { SetIdentityProviderEnabled } from './application/set-identity-provider-enabled.js';
import { UpdateIdentityProvider } from './application/update-identity-provider.js';
import { EnableJustInTimeForOwnDomain } from './application/enable-just-in-time-for-own-domain.js';
import type { AgentRepository } from './domain/agent.repository.js';
import type { AgentSessionRepository } from './domain/agent-session.repository.js';
import type { AgentIdentityProviderRepository } from './domain/agent-identity-provider.repository.js';
import { AGENT_IDENTITY_PROVIDER_MODEL, AGENT_IDENTITY_PROVIDER_REPOSITORY, AGENT_REPOSITORY, AGENT_SESSION_REPOSITORY, CLIENT_KEY_FACTORY, OIDC_FETCH, OIDC_INSTALLATION_FETCH, PROVIDER_DISCOVERY } from './identity.tokens.js';
import { createInstallationFetch } from './infrastructure/oidc/oidc-fetches.js';
import type { ClientKeyFactory } from './application/ports/client-keys.js';
import { GetIdentityProviderClientJwks, GetIdentityProviderClientKeyCertificate, RemoveIdentityProviderClientKey, RotateIdentityProviderClientKey } from './application/client-key-administration.js';
import { ListSignInOptions } from './application/list-sign-in-options.js';
import { RsaClientKeyFactory } from './infrastructure/oidc/rsa-client-key-factory.js';
import type { Clock } from '../shared/kernel/clock.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import type { ProviderDiscovery } from './application/ports/provider-discovery.js';
import { GuardedProviderDiscovery } from './infrastructure/oidc/guarded-provider-discovery.js';
import { createGuardedFetch } from '../shared/infrastructure/jose/guarded-jwks-fetch.js';
import type { GuardedFetch } from '../shared/infrastructure/jose/guarded-jwks-fetch.js';
import type { SecretSealer } from '../shared/application/secret-sealer.js';
import { SECRET_SEALER } from '../shared/infrastructure/secrets/secrets.tokens.js';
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
    useFactory: (providers: AgentIdentityProviderRepository, uow: UnitOfWork, contexts: DomainContextFactory, sealer: SecretSealer, discovery: ProviderDiscovery) =>
      new SyncEnvironmentIdentityProviders(providers, uow, contexts, sealer, discovery),
    inject: [AGENT_IDENTITY_PROVIDER_REPOSITORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, SECRET_SEALER, PROVIDER_DISCOVERY],
  },
  // Single mode (ADR-0046 §10): the providers of `AGENT_IDENTITY_PROVIDERS` are the default tenant's, kept in step at every boot, once the tenant exists. Hosted mode (S9) has no
  // default tenant (and refuses the variable at boot): the seeder does nothing.
  {
    provide: EnvironmentIdentityProvidersSeeder,
    useFactory: (config: ConfigType<typeof agentAuthConfig>, sync: SyncEnvironmentIdentityProviders, tenants: TenantContext, defaultTenant: DefaultTenantSeeder, tenancy: ConfigType<typeof tenancyConfig>) =>
      new EnvironmentIdentityProvidersSeeder(config.providers, sync, tenants, tenancy.mode === TenancyMode.HOSTED ? undefined : DEFAULT_TENANT_ID, defaultTenant),
    inject: [agentAuthConfig.KEY, SyncEnvironmentIdentityProviders, TENANT_CONTEXT, DefaultTenantSeeder, tenancyConfig.KEY],
  },
  // The administration by the TENANT_ADMIN (ADR-0046 §11). Creating, disabling and deleting take the per-tenant administration lock (agents); disabling and deleting also revoke the sessions opened through the provider.
  { provide: IdentityProviderAdministrationPolicy, useFactory: () => new IdentityProviderAdministrationPolicy() },
  {
    provide: ListIdentityProviders,
    useFactory: (providers: AgentIdentityProviderRepository, policy: IdentityProviderAdministrationPolicy, clock: Clock) => new ListIdentityProviders(providers, policy, clock),
    inject: [AGENT_IDENTITY_PROVIDER_REPOSITORY, IdentityProviderAdministrationPolicy, CLOCK],
  },
  // What an organization's OIDC provider serves is fetched with the strict rules of ADR-0046 §9 (https, public addresses, no redirect, a capped answer).
  { provide: OIDC_FETCH, useFactory: (): GuardedFetch => createGuardedFetch() },
  // What a provider of the environment serves (F38) is fetched with the installation's rule: https, or plain http on this machine (the dev identity provider).
  { provide: OIDC_INSTALLATION_FETCH, useFactory: (): GuardedFetch => createInstallationFetch() },
  { provide: PROVIDER_DISCOVERY, useFactory: (strict: GuardedFetch, installation: GuardedFetch) => new GuardedProviderDiscovery({ STRICT: strict, INSTALLATION: installation }), inject: [OIDC_FETCH, OIDC_INSTALLATION_FETCH] },
  { provide: CLIENT_KEY_FACTORY, useFactory: (sealer: SecretSealer) => new RsaClientKeyFactory(sealer), inject: [SECRET_SEALER] },
  {
    provide: CreateIdentityProvider,
    useFactory: (
      providers: AgentIdentityProviderRepository,
      agents: AgentRepository,
      policy: IdentityProviderAdministrationPolicy,
      uow: UnitOfWork,
      contexts: DomainContextFactory,
      sealer: SecretSealer,
      discovery: ProviderDiscovery,
      clientKeys: ClientKeyFactory,
      clock: Clock,
    ) => new CreateIdentityProvider(providers, agents, policy, uow, contexts, { sealer, discovery, clientKeys, clock }),
    inject: [AGENT_IDENTITY_PROVIDER_REPOSITORY, AGENT_REPOSITORY, IdentityProviderAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, SECRET_SEALER, PROVIDER_DISCOVERY, CLIENT_KEY_FACTORY, CLOCK],
  },
  {
    provide: UpdateIdentityProvider,
    useFactory: (
      providers: AgentIdentityProviderRepository,
      policy: IdentityProviderAdministrationPolicy,
      uow: UnitOfWork,
      contexts: DomainContextFactory,
      sealer: SecretSealer,
      discovery: ProviderDiscovery,
      clientKeys: ClientKeyFactory,
      clock: Clock,
    ) => new UpdateIdentityProvider(providers, policy, uow, contexts, { sealer, discovery, clientKeys, clock }),
    inject: [AGENT_IDENTITY_PROVIDER_REPOSITORY, IdentityProviderAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, SECRET_SEALER, PROVIDER_DISCOVERY, CLIENT_KEY_FACTORY, CLOCK],
  },
  // SP-13d: the «Primeros pasos» click that turns JIT on for the administrator's own e-mail domain, through the edit above.
  {
    provide: EnableJustInTimeForOwnDomain,
    useFactory: (agents: AgentRepository, providers: AgentIdentityProviderRepository, policy: IdentityProviderAdministrationPolicy, update: UpdateIdentityProvider) =>
      new EnableJustInTimeForOwnDomain(agents, providers, policy, update),
    inject: [AGENT_REPOSITORY, AGENT_IDENTITY_PROVIDER_REPOSITORY, IdentityProviderAdministrationPolicy, UpdateIdentityProvider],
  },
  // The client keys of private_key_jwt (ADR-0046 §3): rotation and removal by the TENANT_ADMIN, and the public key set the provider fetches.
  {
    provide: RotateIdentityProviderClientKey,
    useFactory: (providers: AgentIdentityProviderRepository, policy: IdentityProviderAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory, clientKeys: ClientKeyFactory, clock: Clock) =>
      new RotateIdentityProviderClientKey(providers, policy, uow, contexts, clientKeys, clock),
    inject: [AGENT_IDENTITY_PROVIDER_REPOSITORY, IdentityProviderAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, CLIENT_KEY_FACTORY, CLOCK],
  },
  {
    provide: RemoveIdentityProviderClientKey,
    useFactory: (providers: AgentIdentityProviderRepository, policy: IdentityProviderAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) => new RemoveIdentityProviderClientKey(providers, policy, uow, contexts),
    inject: [AGENT_IDENTITY_PROVIDER_REPOSITORY, IdentityProviderAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
  { provide: GetIdentityProviderClientJwks, useFactory: (providers: AgentIdentityProviderRepository) => new GetIdentityProviderClientJwks(providers), inject: [AGENT_IDENTITY_PROVIDER_REPOSITORY] },
  { provide: ListSignInOptions, useFactory: (providers: AgentIdentityProviderRepository) => new ListSignInOptions(providers), inject: [AGENT_IDENTITY_PROVIDER_REPOSITORY] },
  {
    provide: GetIdentityProviderClientKeyCertificate,
    useFactory: (providers: AgentIdentityProviderRepository, policy: IdentityProviderAdministrationPolicy) => new GetIdentityProviderClientKeyCertificate(providers, policy),
    inject: [AGENT_IDENTITY_PROVIDER_REPOSITORY, IdentityProviderAdministrationPolicy],
  },
  ...[SetIdentityProviderEnabled, DeleteIdentityProvider].map((useCase) => ({
    provide: useCase,
    useFactory: (providers: AgentIdentityProviderRepository, agents: AgentRepository, sessions: AgentSessionRepository, policy: IdentityProviderAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) =>
      new useCase(providers, agents, sessions, policy, uow, contexts),
    inject: [AGENT_IDENTITY_PROVIDER_REPOSITORY, AGENT_REPOSITORY, AGENT_SESSION_REPOSITORY, IdentityProviderAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  })),
];
