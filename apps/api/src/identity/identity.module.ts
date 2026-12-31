import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { identityEventSchemas } from '@tasuke/contracts';
import type { Connection, Model } from 'mongoose';
import type { EventRecorder } from '../shared/application/event-recorder.js';
import type { RateLimiter } from '../shared/application/rate-limiter.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { InvalidEnvironmentError } from '../config/env.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { GetCurrentSessionIdentity } from './application/get-current-session-identity.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { EVENT_RECORDER, EVENT_SCHEMA_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { EventSchemaRegistry } from '../shared/infrastructure/persistence/event-schema-registry.js';
import { InMemoryRateLimiter } from '../shared/infrastructure/in-memory-rate-limiter.js';
import { SecretSealingModule } from '../shared/infrastructure/secrets/secret-sealing.module.js';
import { OIDC_SIGN_IN_PROVIDERS } from './oidc-sign-in.providers.js';
import { INSTALLATION_SETUP_PROVIDERS } from './installation-setup.providers.js';
import { AGENT_INVITATION_PROVIDERS } from './agent-invitation.providers.js';
import type { AgentInvitationStore } from './application/ports/agent-invitations.js';
import { OfferInstallationSetupCode } from './application/installation-setup.js';
import { InstallationController } from './infrastructure/http/installation.controller.js';
import { AGENT_INVITATION_STORE, SETUP_CODE_CONFIG } from './identity.tokens.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { DIRECTORY_CONNECTION, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { AGGREGATE_WRITER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { IdGenerator } from '../shared/kernel/id-generator.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY, ID_GENERATOR } from '../shared/shared.tokens.js';
import { ActorRefAssembler } from './application/actor-ref.assembler.js';
import { TicketInternalSenderDirectory } from './infrastructure/ticket-internal-sender.directory.js';
import { AgentAdministrationPolicy } from './application/agent-administration.policy.js';
import { BootstrapTenantAdmin } from './application/bootstrap-tenant-admin.js';
import { DeactivateAgent } from './application/deactivate-agent.js';
import { ReactivateAgent } from './application/reactivate-agent.js';
import { AgentAvatarBytes } from './application/agent-avatar-bytes.js';
import { ExchangeAgentToken } from './application/exchange-agent-token.js';
import type { AgentAdmission } from './application/admit-agent-identity.js';
import { IdentifyBridgeAgent } from './application/identify-bridge-agent.js';
import type { AgentIdentityProviderRepository } from './domain/agent-identity-provider.repository.js';
import { OpenAgentSession } from './application/open-agent-session.js';
import { AgentSessionOpener } from './application/agent-session-opener.js';
import { RefreshAgentSession } from './application/refresh-agent-session.js';
import { RevokeAgentSession } from './application/revoke-agent-session.js';
import { GetAgent } from './application/get-agent.js';
import { GetMe } from './application/get-me.js';
import { GrantKnowledgeRole } from './application/grant-knowledge-role.js';
import { GrantProductRole } from './application/grant-product-role.js';
import { LinkAgentIdentity } from './application/link-agent-identity.js';
import { ListAgents } from './application/list-agents.js';
import { ListProductAgents } from './application/list-product-agents.js';
import { ProductMemberReadPolicy } from '../shared/kernel/product-member-read.policy.js';
import type { AgentByIdentityQuery } from './application/ports/agent-by-identity.query.js';
import type { AgentReader } from './application/ports/agent.reader.js';
import type { ContactProfileReader } from './application/ports/contact-profile.reader.js';
import type { ProductExistenceQuery } from './application/ports/product-existence.query.js';
import type { AgentTokenIssuer, ExternalTokenVerifier } from './application/ports/agent-tokens.js';
import type { TeamMembershipReader } from './application/ports/team-membership.reader.js';
import { RegisterAgent } from './application/register-agent.js';
import { RevokeKnowledgeRole } from './application/revoke-knowledge-role.js';
import { SetBulletinPublisher } from './application/set-bulletin-publisher.js';
import { SetPrivacyOfficer } from './application/set-privacy-officer.js';
import { RevokeProductRole } from './application/revoke-product-role.js';
import { SetTenantAdmin } from './application/set-tenant-admin.js';
import type { AgentRepository } from './domain/agent.repository.js';
import { RepositoryAgentActors } from './infrastructure/repository-agent-actors.js';
import type { AgentSessionRepository } from './domain/agent-session.repository.js';
import type { SessionTokens } from './application/ports/session-tokens.js';
import { PRODUCT_EXISTENCE_DIRECTORY, TEAM_MEMBERSHIP_DIRECTORY } from '../products/products.tokens.js';
import { ProductsModule } from '../products/products.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { CONTACT_PROFILE_DIRECTORY } from '../contacts/contacts.tokens.js';
import { ContactAuthGuard } from '../contacts/infrastructure/http/contact-auth.guard.js';
import { AgentStoreModule } from './agent-store.module.js';
import { AGENT_ACTORS, AGENT_NOTICE_PROFILES, TICKET_INTERNAL_SENDER_DIRECTORY, TICKET_AGENT_DIRECTORY, AGENT_BY_IDENTITY_QUERY, AGENT_MODEL, AGENT_READER, AGENT_REPOSITORY, AGENT_SESSION_MODEL, AGENT_SESSION_REPOSITORY, AGENT_TOKENS, SESSION_REFRESH_RATE_LIMITER, SESSION_TOKENS, CONTACT_PROFILE_READER, EXCHANGE_IDENTITY_RATE_LIMITER, EXCHANGE_ADDRESS_RATE_LIMITER, SIGN_IN_OPTIONS_RATE_LIMITER, EXTERNAL_TOKEN_VERIFIER, PRODUCT_EXISTENCE_QUERY, AGENT_ADMISSION, AGENT_IDENTITY_PROVIDER_REPOSITORY, TEAM_MEMBERSHIP_READER, USED_TOKEN_MODEL, USED_TOKEN_STORE } from './identity.tokens.js';
import { API_KEY_EXPORTS, API_KEY_PROVIDERS } from './api-key.providers.js';
import { PERSONAL_ACCESS_TOKEN_EXPORTS, PERSONAL_ACCESS_TOKEN_PROVIDERS } from './personal-access-token.providers.js';
import { PERSONAL_ACCESS_TOKEN_REPOSITORY } from './personal-access-token.tokens.js';
import type { PersonalAccessTokenRepository } from './domain/personal-access-token.repository.js';
import { IntegrationSettingsModule } from '../installation/integration-settings.module.js';
import { ProductErasureModule } from '../products/product-erasure.module.js';
import { IDENTITY_PROVIDER_PROVIDERS } from './identity-provider.providers.js';
import { ListIdentityProviders } from './application/list-identity-providers.js';
import { EnableJustInTimeForOwnDomain } from './application/enable-just-in-time-for-own-domain.js';
import { createAgentTokens, createExternalTokenVerifier } from './infrastructure/agent-auth.factories.js';
import { BootstrapAdminSeeder } from './infrastructure/bootstrap-admin.seeder.js';
import { DEFAULT_TENANT_ID } from '../shared/infrastructure/tenancy/default-tenant.js';
import { tenancyConfig, TenancyMode } from '../shared/infrastructure/tenancy/tenancy.config.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { StartOidcSignIn } from './application/start-oidc-sign-in.js';
import { CompleteOidcSignIn } from './application/complete-oidc-sign-in.js';
import { TENANT_REPOSITORY } from '../tenancy/tenancy.tokens.js';
import type { TenantRepository } from '../tenancy/domain/tenant.repository.js';
import { TenantProfileDirectory } from './infrastructure/tenant-profile.directory.js';
import { InstallationOrganizationTasu } from './infrastructure/organization-tasu.reader.js';
import type { WidgetAppearanceSettings } from '../installation/application/ports/widget-appearance-settings.js';
import { WIDGET_APPEARANCE_SETTINGS } from '../installation/installation.tokens.js';
import { WidgetAppearanceSettingsModule } from '../installation/widget-appearance-settings.module.js';
import { IdentityAgentNoticeProfiles } from './infrastructure/agent-notice-profiles.js';
import { TicketAgentDirectory } from './infrastructure/ticket-agent.directory.js';
import { BULLETIN_AGENT_NAMES, BULLETIN_PUBLISHERS } from '../bulletins/bulletins.tokens.js';
import { PRIVACY_AGENT_NAMES, PRIVACY_OFFICERS } from '../privacy/privacy.tokens.js';
import { KNOWLEDGE_AGENT_NAMES, KNOWLEDGE_AUTHOR_DIRECTORY } from '../knowledge/knowledge.tokens.js';
import { ActiveBulletinPublishers } from './infrastructure/active-bulletin-publishers.js';
import { ActivePrivacyOfficers } from './infrastructure/active-privacy-officers.js';
import { KnowledgeAuthors } from './infrastructure/knowledge-authors.js';
import { TICKET_LIST_AGENT_NAMES, TicketListAgentNames } from './infrastructure/ticket-list-agent-names.js';
import { DefaultTenantSeeder } from '../tenancy/infrastructure/default-tenant.seeder.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { agentAuthConfig } from './infrastructure/config/agent-auth.config.js';
import { bootstrapAdminConfig } from './infrastructure/config/bootstrap-admin.config.js';
import { apiPublicUrlConfig } from './infrastructure/config/api-public-url.config.js';
import { ClientKeySetUrls } from './infrastructure/http/client-key-set-urls.js';
import { agentSessionConfig } from './infrastructure/config/agent-session.config.js';
import { CryptoSessionTokens } from './infrastructure/crypto-session-tokens.js';
import { exchangeRateLimitConfig } from './infrastructure/config/exchange-rate-limit.config.js';
import { signInOptionsRateLimitConfig } from './infrastructure/config/sign-in-options-rate-limit.config.js';
import { AgentAuthGuard } from './infrastructure/http/agent-auth.guard.js';
import { AgentsController } from './infrastructure/http/agents.controller.js';
import { ProductAgentsController } from './infrastructure/http/product-agents.controller.js';
import { ApiKeysController } from './infrastructure/http/api-keys.controller.js';
import { PersonalAccessTokensController } from './infrastructure/http/personal-access-tokens.controller.js';
import { PersonalAccessTokensOwnController } from './infrastructure/http/personal-access-tokens-own.controller.js';
import { CallerGuard } from './infrastructure/http/caller.guard.js';
import { MeController } from './infrastructure/http/me.controller.js';
import { AgentAvatarsController } from './infrastructure/http/agent-avatars.controller.js';
import { ProfileController } from './infrastructure/http/profile.controller.js';
import { IdentityProvidersController } from './infrastructure/http/identity-providers.controller.js';
import { AuthController } from './infrastructure/http/auth.controller.js';
import { ExchangeAddressBrake } from './infrastructure/http/exchange-address-brake.js';
import { ExchangeAddressGuard } from './infrastructure/http/exchange-address.guard.js';
import { SignInOptionsAddressGuard } from './infrastructure/http/sign-in-options-address.guard.js';
import type { AgentDoc } from './infrastructure/persistence/agent.schema.js';
import { AgentSessionSchema } from './infrastructure/persistence/agent-session.schema.js';
import type { AgentSessionDoc } from './infrastructure/persistence/agent-session.schema.js';
import { MongoAgentSessionRepository } from './infrastructure/persistence/mongo-agent-session.repository.js';
import { MongoUsedTokenStore } from './infrastructure/persistence/mongo-used-token.store.js';
import { UsedTokenSchema } from './infrastructure/persistence/used-token.schema.js';
import type { UsedTokenDoc } from './infrastructure/persistence/used-token.schema.js';
import type { UsedTokenStore } from './application/ports/used-token.store.js';
import { AGENT_PROFILE_EXPORTS, AGENT_PROFILE_PROVIDERS } from './agent-profile.providers.js';
import { SchedulingModule } from '../shared/infrastructure/scheduling/scheduling.module.js';
import { attachmentsConfig } from '../ticketing/infrastructure/attachments/attachments.config.js';
import { MongoAgentReader } from './infrastructure/persistence/mongo-agent.reader.js';

/** Registers the payload contract of every identity event before the dispatcher starts (ADR-0021). */
@Injectable()
class IdentityEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(identityEventSchemas)) this.schemas.register(type, schema);
  }
}

/** The administration use cases that need only the agents, the policy and the unit of work. The grants of a role also ask the products context (below). */
type AgentOnlyUseCase = typeof RegisterAgent | typeof RevokeProductRole | typeof RevokeKnowledgeRole | typeof SetBulletinPublisher | typeof SetPrivacyOfficer;
const AGENT_ONLY_USE_CASES: readonly AgentOnlyUseCase[] = [RegisterAgent, RevokeProductRole, RevokeKnowledgeRole, SetBulletinPublisher, SetPrivacyOfficer];
/** A role in Desk and a role in Dojo (ADR-0170 §9): granted apart, with the same collaborators. */
const ROLE_GRANTS: ReadonlyArray<typeof GrantProductRole | typeof GrantKnowledgeRole> = [GrantProductRole, GrantKnowledgeRole];
const ADMINISTRATION_USE_CASES = [...AGENT_ONLY_USE_CASES, ...ROLE_GRANTS, LinkAgentIdentity, SetTenantAdmin, DeactivateAgent, ReactivateAgent] as const;

/**
 * Identity context (ADR-0017): agents, their identities, roles and the tenant admin mark, plus agent
 * authentication (ADR-0016): `POST /v1/auth/exchange` and `AgentAuthGuard` (`@CurrentActor()`), and service API keys
 * (`ApiKeyGuard`, `@RequireScopes()`, create/revoke use cases). Modules that use a guard import this one. The
 * use cases are exported for the admin endpoints of the next slices. Teams and products belong to the products context:
 * `TEAM_MEMBERSHIP_READER` and `PRODUCT_EXISTENCE_QUERY` are bound to its adapters, and the agents store lives in
 * `AgentStoreModule` (re-exported here) so that products can ask about agents without a module cycle.
 */
@Module({
  imports: [MongoModule, EventingModule, SharedModule, SchedulingModule, SecretSealingModule, TenancyModule, AgentStoreModule, ProductsModule, IntegrationSettingsModule, ProductErasureModule, ContactsModule, WidgetAppearanceSettingsModule, ConfigModule.forFeature(bootstrapAdminConfig), ConfigModule.forFeature(agentAuthConfig), ConfigModule.forFeature(exchangeRateLimitConfig), ConfigModule.forFeature(agentSessionConfig), ConfigModule.forFeature(apiPublicUrlConfig), ConfigModule.forFeature(signInOptionsRateLimitConfig), ConfigModule.forFeature(tenancyConfig), ConfigModule.forFeature(attachmentsConfig)],
  controllers: [AuthController, AgentsController, AgentAvatarsController, ProductAgentsController, ApiKeysController, PersonalAccessTokensController, PersonalAccessTokensOwnController, MeController, ProfileController, IdentityProvidersController, InstallationController],
  providers: [
    { provide: AGENT_BY_IDENTITY_QUERY, useExisting: AGENT_REPOSITORY },
    { provide: TICKET_AGENT_DIRECTORY, useFactory: (agents: AgentRepository) => new TicketAgentDirectory(agents), inject: [AGENT_REPOSITORY] },
    // ADR-0161 §5: the names of many agents in one read, for the ticket list's order by assignee (a port of its own: the one-name directory stays narrow).
    { provide: TICKET_LIST_AGENT_NAMES, useFactory: (agents: AgentRepository) => new TicketListAgentNames(agents), inject: [AGENT_REPOSITORY] },
    // ADR-0170 §1: who wrote or published an article, by the same read.
    { provide: KNOWLEDGE_AGENT_NAMES, useExisting: TICKET_LIST_AGENT_NAMES },
    { provide: BULLETIN_AGENT_NAMES, useExisting: TICKET_LIST_AGENT_NAMES },
    // ADR-0191 §1: who attended a request about personal data, by the same read.
    { provide: PRIVACY_AGENT_NAMES, useExisting: TICKET_LIST_AGENT_NAMES },
    { provide: PRIVACY_OFFICERS, useFactory: (reader: AgentReader) => new ActivePrivacyOfficers(reader), inject: [AGENT_READER] },
    { provide: BULLETIN_PUBLISHERS, useFactory: (reader: AgentReader) => new ActiveBulletinPublishers(reader), inject: [AGENT_READER] },
    { provide: KNOWLEDGE_AUTHOR_DIRECTORY, useFactory: (reader: AgentReader) => new KnowledgeAuthors(reader), inject: [AGENT_READER] },
    // ADR-0140 §3: the Slack context asks the e-mail, language and notification preferences of an agent to send them a notice as a direct message.
    { provide: AGENT_NOTICE_PROFILES, useFactory: (agents: AgentRepository) => new IdentityAgentNoticeProfiles(agents), inject: [AGENT_REPOSITORY] },
    {
      provide: TICKET_INTERNAL_SENDER_DIRECTORY,
      useFactory: (model: Model<AgentDoc>, tenants: TenantContext, assembler: ActorRefAssembler) => new TicketInternalSenderDirectory(new TenantScopedCollection(model, tenants), assembler),
      inject: [AGENT_MODEL, TENANT_CONTEXT, ActorRefAssembler],
    },
    // Ports of this context, implemented by the products context: ActorRef.teamIds and the product of an API key.
    // `TEAM_MEMBERSHIP_READER` costs one indexed read (`teams.members`) per authenticated request, on purpose: a cache
    // would keep a removed member's reply power alive until it expired (golden rules 1 and 9). Accepted until
    // measurements say otherwise; any cache must then be invalidated by `products.team-member-removed`, never by a TTL alone.
    { provide: TEAM_MEMBERSHIP_READER, useExisting: TEAM_MEMBERSHIP_DIRECTORY },
    { provide: PRODUCT_EXISTENCE_QUERY, useExisting: PRODUCT_EXISTENCE_DIRECTORY },
    { provide: AgentAdministrationPolicy, useFactory: () => new AgentAdministrationPolicy() },
    ...AGENT_ONLY_USE_CASES.map((useCase) => ({
      provide: useCase,
      useFactory: (agents: AgentRepository, policy: AgentAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) => new useCase(agents, policy, uow, contexts),
      inject: [AGENT_REPOSITORY, AgentAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    })),
    // A reactivation erases the image and the preferences the erasure after the deactivation has not reached yet, and deletes the image bytes (ADR-0102 §9.2).
    {
      provide: ReactivateAgent,
      useFactory: (agents: AgentRepository, policy: AgentAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory, bytes: AgentAvatarBytes) =>
        new ReactivateAgent(agents, policy, uow, contexts, bytes),
      inject: [AGENT_REPOSITORY, AgentAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, AgentAvatarBytes],
    },
    // A link by hand burns the agent's live invitation in its unit of work (ADR-0069 §5).
    {
      provide: LinkAgentIdentity,
      useFactory: (agents: AgentRepository, policy: AgentAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory, invitations: AgentInvitationStore, events: EventRecorder) =>
        new LinkAgentIdentity(agents, policy, uow, contexts, invitations, events),
      inject: [AGENT_REPOSITORY, AgentAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, AGENT_INVITATION_STORE, EVENT_RECORDER],
    },
    ...ROLE_GRANTS.map((useCase) => ({
      provide: useCase,
      useFactory: (agents: AgentRepository, products: ProductExistenceQuery, policy: AgentAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) =>
        new useCase(agents, products, policy, uow, contexts),
      inject: [AGENT_REPOSITORY, PRODUCT_EXISTENCE_QUERY, AgentAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    })),
    // The panel sessions (ADR-0040): the store, and offboarding, which revokes the sessions of the agent it deactivates in the same unit of work.
    // Both in the directory database (ADR-0030 §3): a refresh finds the tenant of its session there, and a used provider token is refused in every tenant.
    { provide: AGENT_SESSION_MODEL, useFactory: (directory: Connection) => directory.model<AgentSessionDoc>('AgentSession', AgentSessionSchema), inject: [DIRECTORY_CONNECTION] },
    {
      provide: AGENT_SESSION_REPOSITORY,
      useFactory: (model: Model<AgentSessionDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoAgentSessionRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [AGENT_SESSION_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    // Changes of an admin keep somebody able to sign in through an enabled provider (ADR-0046 §11), so they read the providers of the organization.
    {
      provide: SetTenantAdmin,
      useFactory: (agents: AgentRepository, policy: AgentAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory, providers: AgentIdentityProviderRepository) =>
        new SetTenantAdmin(agents, policy, uow, contexts, providers),
      inject: [AGENT_REPOSITORY, AgentAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, AGENT_IDENTITY_PROVIDER_REPOSITORY],
    },
    {
      provide: DeactivateAgent,
      useFactory: (
        agents: AgentRepository,
        policy: AgentAdministrationPolicy,
        uow: UnitOfWork,
        contexts: DomainContextFactory,
        sessions: AgentSessionRepository,
        providers: AgentIdentityProviderRepository,
        invitations: AgentInvitationStore,
        events: EventRecorder,
        personalAccessTokens: PersonalAccessTokenRepository,
      ) => new DeactivateAgent(agents, policy, uow, contexts, sessions, providers, invitations, events, personalAccessTokens),
      inject: [AGENT_REPOSITORY, AgentAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, AGENT_SESSION_REPOSITORY, AGENT_IDENTITY_PROVIDER_REPOSITORY, AGENT_INVITATION_STORE, EVENT_RECORDER, PERSONAL_ACCESS_TOKEN_REPOSITORY],
    },
    // The read side of the agents: the list and the detail for the tenant admins and the product admins (ADR-0036) and the reduced list of a product's agents for its members
    // (ADR-0038). The reader only reads; the policy of each use case decides who may.
    { provide: AGENT_READER, useFactory: (model: Model<AgentDoc>, tenants: TenantContext) => new MongoAgentReader(new TenantScopedCollection(model, tenants)), inject: [AGENT_MODEL, TENANT_CONTEXT] },
    { provide: ProductMemberReadPolicy, useFactory: () => new ProductMemberReadPolicy() },
    { provide: ListProductAgents, useFactory: (reader: AgentReader, policy: ProductMemberReadPolicy) => new ListProductAgents(reader, policy), inject: [AGENT_READER, ProductMemberReadPolicy] },
    {
      provide: ListAgents,
      useFactory: (reader: AgentReader, policy: AgentAdministrationPolicy, invitations: AgentInvitationStore, clock: Clock) => new ListAgents(reader, policy, invitations, clock),
      inject: [AGENT_READER, AgentAdministrationPolicy, AGENT_INVITATION_STORE, CLOCK],
    },
    {
      provide: GetAgent,
      useFactory: (reader: AgentReader, policy: AgentAdministrationPolicy, invitations: AgentInvitationStore, clock: Clock) => new GetAgent(reader, policy, invitations, clock),
      inject: [AGENT_READER, AgentAdministrationPolicy, AGENT_INVITATION_STORE, CLOCK],
    },
    // F65: the public URL of a provider's client key set, said by the API when its own public URL is configured.
    {
      provide: ClientKeySetUrls,
      useFactory: (config: ConfigType<typeof apiPublicUrlConfig>, tenants: TenantRepository) => new ClientKeySetUrls(config, tenants),
      inject: [apiPublicUrlConfig.KEY, TENANT_REPOSITORY],
    },
    // "Who is calling" (`GET /v1/me`): an agent is answered from the agents' read model and a customer's name is asked of the contacts context through a port.
    { provide: CONTACT_PROFILE_READER, useExisting: CONTACT_PROFILE_DIRECTORY },
    {
      provide: GetMe,
      useFactory: (agents: AgentRepository, contacts: ContactProfileReader, tenants: TenantRepository, settings: WidgetAppearanceSettings) =>
        new GetMe(agents, contacts, new TenantProfileDirectory(tenants), new InstallationOrganizationTasu(settings)),
      inject: [AGENT_REPOSITORY, CONTACT_PROFILE_READER, TENANT_REPOSITORY, WIDGET_APPEARANCE_SETTINGS],
    },
    // The guards `CallerGuard` chooses between: Nest builds a guard named in `@UseGuards` in the module of its controller, and the one that chooses injects the two.
    AgentAuthGuard,
    ContactAuthGuard,
    CallerGuard,
    {
      provide: ActorRefAssembler,
      useFactory: (teams: TeamMembershipReader) => new ActorRefAssembler(teams),
      inject: [TEAM_MEMBERSHIP_READER],
    },
    // ADR-0076 §2: work a scheduler task does on an agent's behalf acts as what the agent is when it runs.
    { provide: AGENT_ACTORS, useFactory: (agents: AgentRepository, assembler: ActorRefAssembler) => new RepositoryAgentActors(agents, assembler), inject: [AGENT_REPOSITORY, ActorRefAssembler] },
    {
      provide: BootstrapTenantAdmin,
      useFactory: (agents: AgentRepository, uow: UnitOfWork, contexts: DomainContextFactory) => new BootstrapTenantAdmin(agents, uow, contexts),
      inject: [AGENT_REPOSITORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: BootstrapAdminSeeder,
      // The first admin belongs to the default tenant (ADR-0030): the seeder awaits the tenant's seeding first. Hosted mode (S9) has none: the seeder does nothing.
      // ADR-0052 §4: without BOOTSTRAP_ADMIN_*, the boot offers a setup code to claim the first admin.
      useFactory: (
        config: ConfigType<typeof bootstrapAdminConfig>,
        bootstrap: BootstrapTenantAdmin,
        tenants: TenantContext,
        defaultTenant: DefaultTenantSeeder,
        tenancy: ConfigType<typeof tenancyConfig>,
        setupCode: OfferInstallationSetupCode,
        setupCodeConfig: { readonly offerAtBoot: boolean },
      ) =>
        new BootstrapAdminSeeder(config.admin, bootstrap, tenants, tenancy.mode === TenancyMode.HOSTED ? undefined : DEFAULT_TENANT_ID, defaultTenant, setupCodeConfig.offerAtBoot ? setupCode : undefined),
      inject: [bootstrapAdminConfig.KEY, BootstrapTenantAdmin, TENANT_CONTEXT, DefaultTenantSeeder, tenancyConfig.KEY, OfferInstallationSetupCode, SETUP_CODE_CONFIG],
    },
    {
      provide: AGENT_TOKENS,
      useFactory: (config: ConfigType<typeof agentAuthConfig>, clock: Clock, ids: IdGenerator) => createAgentTokens(config, clock, ids),
      inject: [agentAuthConfig.KEY, CLOCK, ID_GENERATOR],
    },
    // Single use of the provider tokens (A8): shared by every replica, forgotten by a TTL index once the token could no longer verify.
    { provide: USED_TOKEN_MODEL, useFactory: (directory: Connection) => directory.model<UsedTokenDoc>('UsedToken', UsedTokenSchema), inject: [DIRECTORY_CONNECTION] },
    { provide: USED_TOKEN_STORE, useFactory: (model: Model<UsedTokenDoc>) => new MongoUsedTokenStore(model), inject: [USED_TOKEN_MODEL] },
    {
      provide: EXTERNAL_TOKEN_VERIFIER,
      useFactory: (clock: Clock, usedTokens: UsedTokenStore) => createExternalTokenVerifier(clock, usedTokens),
      inject: [CLOCK, USED_TOKEN_STORE],
    },
    // What signing an agent in needs (ADR-0046 §7): the verifier, the providers of the organization of the sign-in, the agents and the budget of each verified identity.
    {
      provide: AGENT_ADMISSION,
      useFactory: (verifier: ExternalTokenVerifier, providers: AgentIdentityProviderRepository, agents: AgentByIdentityQuery, identityLimiter: RateLimiter): AgentAdmission => ({
        verifier, providers, agents, identityLimiter, logger: new NestAppLogger('AgentAdmission'),
      }),
      inject: [EXTERNAL_TOKEN_VERIFIER, AGENT_IDENTITY_PROVIDER_REPOSITORY, AGENT_BY_IDENTITY_QUERY, EXCHANGE_IDENTITY_RATE_LIMITER],
    },
    {
      provide: ExchangeAgentToken,
      useFactory: (admission: AgentAdmission, tokens: AgentTokenIssuer | undefined, events: EventRecorder, contexts: DomainContextFactory) => new ExchangeAgentToken(admission, tokens, events, contexts),
      inject: [AGENT_ADMISSION, AGENT_TOKENS, EVENT_RECORDER, DOMAIN_CONTEXT_FACTORY],
    },
    // The token exchange counts its callers (docs/07), in this process; another adapter of the same port (a shared store) replaces them. The budget of each verified identity, and a
    // coarse brake per client address that counts only the tokens that did not verify. Numbers from the environment (`EXCHANGE_RATE_LIMIT_*`).
    {
      provide: EXCHANGE_IDENTITY_RATE_LIMITER,
      useFactory: (config: ConfigType<typeof exchangeRateLimitConfig>, clock: Clock) => new InMemoryRateLimiter(clock, config.identity),
      inject: [exchangeRateLimitConfig.KEY, CLOCK],
    },
    {
      provide: SIGN_IN_OPTIONS_RATE_LIMITER,
      useFactory: (config: ConfigType<typeof signInOptionsRateLimitConfig>, clock: Clock) => new InMemoryRateLimiter(clock, config),
      inject: [signInOptionsRateLimitConfig.KEY, CLOCK],
    },
    {
      provide: EXCHANGE_ADDRESS_RATE_LIMITER,
      useFactory: (config: ConfigType<typeof exchangeRateLimitConfig>, clock: Clock) => new InMemoryRateLimiter(clock, config.address),
      inject: [exchangeRateLimitConfig.KEY, CLOCK],
    },
    // The secret the successor of a refresh token is derived from (R4 revised, ADR-0040). Required wherever sessions can be served: wherever agent tokens can be signed
    // (`AGENT_TOKEN_SIGNING_KEY`), since any organization may configure its providers at runtime (ADR-0046). Without a signing key no session exists, and a random one that
    // nothing uses keeps the provider buildable.
    {
      provide: SESSION_TOKENS,
      useFactory: (config: ConfigType<typeof agentSessionConfig>, auth: ConfigType<typeof agentAuthConfig>) => {
        if (config.tokenSecret !== undefined) return new CryptoSessionTokens(config.tokenSecret);
        if (auth.tokenKey !== undefined) throw new InvalidEnvironmentError(['AGENT_SESSION_TOKEN_SECRET']);
        return new CryptoSessionTokens(randomBytes(32));
      },
      inject: [agentSessionConfig.KEY, agentAuthConfig.KEY],
    },
    {
      provide: SESSION_REFRESH_RATE_LIMITER,
      useFactory: (config: ConfigType<typeof agentSessionConfig>, clock: Clock) => new InMemoryRateLimiter(clock, config.refreshBudget),
      inject: [agentSessionConfig.KEY, CLOCK],
    },
    // The session of the panel BFF (ADR-0040). Opening one admits the agent exactly as the token exchange does (same verifier, same budget of the verified identity); a refresh
    // re-checks the agent; the three share the per-address brake of the exchange.
    {
      provide: OpenAgentSession,
      // F47: the same opener as the OIDC code flow's (`AgentSessionOpener`, provided with it).
      useFactory: (admission: AgentAdmission, opener: AgentSessionOpener) => new OpenAgentSession(admission, opener),
      inject: [AGENT_ADMISSION, AgentSessionOpener],
    },
    // ADR-0103 §2: the bridge sign-in of an MCP authorization admits the agent like the opening of a session, and opens none.
    { provide: IdentifyBridgeAgent, useFactory: (admission: AgentAdmission) => new IdentifyBridgeAgent(admission), inject: [AGENT_ADMISSION] },
    {
      provide: RefreshAgentSession,
      useFactory: (
        agents: AgentByIdentityQuery,
        providers: AgentIdentityProviderRepository,
        tokens: AgentTokenIssuer | undefined,
        sessions: AgentSessionRepository,
        secrets: SessionTokens,
        contexts: DomainContextFactory,
        sessionLimiter: RateLimiter,
        config: ConfigType<typeof agentSessionConfig>,
      ) => new RefreshAgentSession(agents, providers, tokens, sessions, secrets, contexts, sessionLimiter, config.policy),
      inject: [AGENT_BY_IDENTITY_QUERY, AGENT_IDENTITY_PROVIDER_REPOSITORY, AGENT_TOKENS, AGENT_SESSION_REPOSITORY, SESSION_TOKENS, DOMAIN_CONTEXT_FACTORY, SESSION_REFRESH_RATE_LIMITER, agentSessionConfig.KEY],
    },
    {
      provide: RevokeAgentSession,
      useFactory: (sessions: AgentSessionRepository, secrets: SessionTokens, contexts: DomainContextFactory) => new RevokeAgentSession(sessions, secrets, contexts),
      inject: [AGENT_SESSION_REPOSITORY, SESSION_TOKENS, DOMAIN_CONTEXT_FACTORY],
    },
    // ADR-0102 §4, §2.7: which identity a request of the panel signed in with (the session its access token names), for the profile controllers.
    {
      provide: GetCurrentSessionIdentity,
      useFactory: (sessions: AgentSessionRepository, clock: Clock) => new GetCurrentSessionIdentity(sessions, clock),
      inject: [AGENT_SESSION_REPOSITORY, CLOCK],
    },
    ExchangeAddressBrake,
    ExchangeAddressGuard,
    SignInOptionsAddressGuard,
    ...API_KEY_PROVIDERS,
    ...PERSONAL_ACCESS_TOKEN_PROVIDERS, // ADR-0131
    ...IDENTITY_PROVIDER_PROVIDERS,
    ...OIDC_SIGN_IN_PROVIDERS,
    ...INSTALLATION_SETUP_PROVIDERS,
    ...AGENT_INVITATION_PROVIDERS,
    ...AGENT_PROFILE_PROVIDERS,
    IdentityEventRegistration,
  ],
  exports: [
    IdentifyBridgeAgent, // ADR-0103 §2: the MCP authorization binds a bridge sign-in to its transaction
    TICKET_AGENT_DIRECTORY,
    TICKET_LIST_AGENT_NAMES,
    KNOWLEDGE_AGENT_NAMES,
    BULLETIN_AGENT_NAMES,
    BULLETIN_PUBLISHERS,
    PRIVACY_AGENT_NAMES,
    PRIVACY_OFFICERS,
    KNOWLEDGE_AUTHOR_DIRECTORY,
    AGENT_NOTICE_PROFILES,
    TICKET_INTERNAL_SENDER_DIRECTORY,
    ...ADMINISTRATION_USE_CASES,
    ListAgents,
    GetAgent,
    ListIdentityProviders, // SP-13d: the «Primeros pasos» of the installation read the providers and their JIT
    EnableJustInTimeForOwnDomain,
    ActorRefAssembler,
    AGENT_ACTORS,
    AGENT_TOKENS, // what `AgentAuthGuard` injects in the module that uses it
    BootstrapTenantAdmin,
    AGENT_BY_IDENTITY_QUERY,
    AGENT_IDENTITY_PROVIDER_REPOSITORY, // ADR-0103 §3: the MCP token endpoint asks whether the provider a grant was authorized with is still usable
    StartOidcSignIn, // ADR-0103 §2: the MCP authorization starts its sign-in with the purpose MCP_AUTHORIZATION
    CompleteOidcSignIn, // and binds its return to the authorization (`identify`), opening no panel session
    AgentStoreModule, // re-exports AGENT_REPOSITORY (the guards inject it) and the agents model
    AgentAdministrationPolicy,
    ...AGENT_PROFILE_EXPORTS,
    ...PERSONAL_ACCESS_TOKEN_EXPORTS, // ADR-0131: the use cases of the tokens and what the guard of a later slice injects
    ...API_KEY_EXPORTS, // what `ApiKeyGuard` injects in the module that uses it, and the use cases
  ],
})
export class IdentityModule {}
