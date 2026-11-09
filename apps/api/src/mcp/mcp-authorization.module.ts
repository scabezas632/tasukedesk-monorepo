import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { mcpEventSchemas } from '@tasuke/contracts';
import type { Connection, Model } from 'mongoose';
import { CompleteOidcSignIn } from '../identity/application/complete-oidc-sign-in.js';
import { IdentifyBridgeAgent } from '../identity/application/identify-bridge-agent.js';
import { StartOidcSignIn } from '../identity/application/start-oidc-sign-in.js';
import { IdentityModule } from '../identity/identity.module.js';
import type { AgentByIdentityQuery } from '../identity/application/ports/agent-by-identity.query.js';
import type { AgentIdentityProviderRepository } from '../identity/domain/agent-identity-provider.repository.js';
import { AGENT_ACTORS, AGENT_BY_IDENTITY_QUERY, AGENT_IDENTITY_PROVIDER_REPOSITORY, TICKET_AGENT_DIRECTORY } from '../identity/identity.tokens.js';
import { InvalidEnvironmentError } from '../config/env.js';
import { agentSessionConfig } from '../identity/infrastructure/config/agent-session.config.js';
import { McpClientSwitch } from '../installation/application/mcp-clients.js';
import { IntegrationSettingsModule } from '../installation/integration-settings.module.js';
import type { AgentActors } from '../shared/application/agent-actors.js';
import type { EventRecorder } from '../shared/application/event-recorder.js';
import type { RateLimiter } from '../shared/application/rate-limiter.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { ORGANIZATIONS_BY_SLUG, TENANT_RESOLVER } from '../shared/infrastructure/directory/directory.tokens.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { MongoRateLimiter } from '../shared/infrastructure/mongo-rate-limiter.js';
import type { RateLimitWindowDoc } from '../shared/infrastructure/mongo-rate-limiter.js';
import { AGGREGATE_WRITER, EVENT_HANDLER_REGISTRY, EVENT_RECORDER, EVENT_SCHEMA_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import type { EventSchemaRegistry } from '../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { secretSealingConfig } from '../shared/infrastructure/secrets/secret-sealing.config.js';
import type { SecretSealingConfig } from '../shared/infrastructure/secrets/secret-sealing.config.js';
import { DIRECTORY_CONNECTION, TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { OrganizationsBySlug } from '../shared/infrastructure/tenancy/organizations-by-slug.js';
import type { RequestTenant } from '../shared/infrastructure/tenancy/request-tenant.js';
import { tenancyConfig, TenancyMode } from '../shared/infrastructure/tenancy/tenancy.config.js';
import type { TenancyConfig } from '../shared/infrastructure/tenancy/tenancy.config.js';
import { REQUEST_TENANT, TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { TenantResolver } from '../shared/infrastructure/tenancy/tenant-resolver.js';
import type { Clock } from '../shared/kernel/clock.js';
import { SharedModule } from '../shared/shared.module.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import type { TenantRepository } from '../tenancy/domain/tenant.repository.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { TENANT_REPOSITORY } from '../tenancy/tenancy.tokens.js';
import type { AgentDirectory } from '../ticketing/application/ports/agent.directory.js';
import { McpAuthorization } from './application/mcp-authorization.js';
import { ListOwnMcpGrants, RevokeOwnMcpGrant } from './application/own-mcp-grants.js';
import { OwnMcpGrantsController } from './infrastructure/http/own-mcp-grants.controller.js';
import { McpRateLimitsModule } from './mcp-rate-limits.module.js';
import { McpSigningKeys } from './application/mcp-signing-keys.js';
import { McpTokenEndpoint } from './application/mcp-token-endpoint.js';
import { RotateMcpSigningKey } from './application/rotate-mcp-signing-key.js';
import { McpSigningKeysController } from './infrastructure/http/mcp-signing-keys.controller.js';
import type { McpAccessTokenSigner, McpAccessTokenVerifier } from './application/ports/mcp-access-tokens.js';
import { OAuthTokenController } from './infrastructure/http/oauth-token.controller.js';
import { CryptoMcpRefreshTokens } from './infrastructure/keys/crypto-mcp-refresh-tokens.js';
import { IdentityProviderGrantRevocation, McpClientsConfiguredGrantRevocation } from './infrastructure/messaging/mcp-grant-revocation.handlers.js';
import type { McpAuthorizationCodeStore, McpAuthorizationTransactionStore } from './application/ports/mcp-authorization.js';
import { HostMcpOrganizations } from './infrastructure/http/host-mcp-organizations.js';
import { McpAuthorizationTransactionsController, OAuthAuthorizeController, OAuthMetadataController } from './infrastructure/http/oauth-authorization.controller.js';
import { CryptoMcpOAuthSecrets, IdentityAgentSignIn } from './infrastructure/identity-agent-sign-in.js';
import { mcpAuthorizationConfig } from './infrastructure/mcp-authorization.config.js';
import { McpAuthorizationCodeSchema, McpAuthorizationTransactionSchema } from './infrastructure/persistence/mcp-authorization.schema.js';
import type { McpAuthorizationCodeDoc, McpAuthorizationTransactionDoc } from './infrastructure/persistence/mcp-authorization.schema.js';
import { MongoMcpAuthorizationCodeStore, MongoMcpAuthorizationTransactionStore } from './infrastructure/persistence/mongo-mcp-authorization.stores.js';
import { McpGrantSchema } from './infrastructure/persistence/mcp-grant.schema.js';
import type { McpGrantDoc } from './infrastructure/persistence/mcp-grant.schema.js';
import { MongoMcpGrantRepository } from './infrastructure/persistence/mongo-mcp-grant.repository.js';
import type { McpGrantRepository } from './domain/mcp-grant.repository.js';
import { McpModule } from './mcp.module.js';
import { MCP_AUTHORIZATION_CODE_MODEL, MCP_AUTHORIZATION_TRANSACTION_MODEL, MCP_ACCESS_TOKENS, MCP_GRANT_MODEL, MCP_GRANT_REPOSITORY, MCP_OAUTH_ADDRESS_RATE_LIMITER, MCP_OAUTH_METADATA_RATE_LIMITER, MCP_RATE_LIMIT_WINDOW_MODEL, MCP_TOKEN_RATE_LIMITER } from './mcp.tokens.js';

/**
 * Registers the payload contract of every MCP event before the dispatcher starts (ADR-0021): an event without one is refused by the outbox mapper. And the consumers
 * that revoke grants: disabling a client of `mcpClients` (ADR-0103 §6) and disabling or deleting an identity provider (ADR-0046 §12).
 */
@Injectable()
class McpEventRegistration implements OnModuleInit {
  constructor(
    @Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry,
    @Inject(EVENT_HANDLER_REGISTRY) private readonly handlers: EventHandlerRegistry,
    @Inject(MCP_GRANT_REPOSITORY) private readonly grants: McpGrantRepository,
    @Inject(DOMAIN_CONTEXT_FACTORY) private readonly contexts: DomainContextFactory,
  ) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(mcpEventSchemas)) this.schemas.register(type, schema);
    this.handlers.register(new McpClientsConfiguredGrantRevocation(this.grants, this.contexts));
    this.handlers.register(new IdentityProviderGrantRevocation(this.grants, this.contexts));
  }
}

/**
 * ADR-0103 §8: the budget of each client address at `/v1/oauth/authorize`, shared by every replica (Mongo). A person connects an AI client a few times a day; 60 a
 * minute stops a flood. Per address only there: the token endpoint counts per client and agent.
 */
export const OAUTH_ADDRESS_RATE_LIMIT = { name: 'mcp-oauth-address', limit: 60, windowSeconds: 60 } as const;

/**
 * ADR-0103 §8, decided 2026-11-08: the budget of each client address at the metadata (`/.well-known/oauth-authorization-server`, and the PRM from slice 3c),
 * shared by every replica (Mongo). Its own, ten times the authorization endpoint's: in hosted mode claude.ai and Desktop read the metadata of every organization
 * from Anthropic's one range of addresses, and reading them changes nothing.
 */
export const OAUTH_METADATA_RATE_LIMIT = { name: 'mcp-oauth-metadata', limit: 600, windowSeconds: 60 } as const;

/**
 * ADR-0103 §8: the budget of each client and agent at `/v1/oauth/token`, shared by every replica (Mongo). A client refreshes about every 15 minutes and redeems a
 * code a few times a day; 30 a minute leaves room for its retries only.
 */
export const OAUTH_TOKEN_RATE_LIMIT = { name: 'mcp-oauth-token', limit: 30, windowSeconds: 60 } as const;

/**
 * ADR-0103 §2-§5, §7-§9 (slice 3b): Tasuke as the OAuth 2.1 authorization server of the MCP. The metadata at the root, `/v1/oauth/authorize`, and the API of
 * the panel's sign-in and consent screens, the token and revocation endpoints (RFC 6749, RFC 7009) with the grants and their rotated refresh tokens.
 */
/**
 * The successors of MCP refresh tokens derive from the panel sessions' server secret, with their own label (`CryptoMcpRefreshTokens`), so every replica and every
 * restart derives the same one. Required wherever MCP access tokens can be signed (a sealing key exists for the key ring, ADR-0103 §3): the boot fails naming
 * only the variable, as the identity module does where agent tokens can be signed. Without a sealing key no MCP token is ever signed, so no grant is kept and no
 * successor is ever derived: a random secret that nothing uses keeps the provider buildable there (the identity module's rule).
 */
function mcpRefreshTokensOf(session: ConfigType<typeof agentSessionConfig>, sealing: SecretSealingConfig): CryptoMcpRefreshTokens {
  if (session.tokenSecret !== undefined) return new CryptoMcpRefreshTokens(session.tokenSecret);
  if (sealing.keyring !== undefined) throw new InvalidEnvironmentError(['AGENT_SESSION_TOKEN_SECRET']);
  return new CryptoMcpRefreshTokens(randomBytes(32));
}

@Module({
  imports: [SharedModule, MongoModule, EventingModule, TenancyModule, McpModule, McpRateLimitsModule, IdentityModule, IntegrationSettingsModule, ConfigModule.forFeature(mcpAuthorizationConfig), ConfigModule.forFeature(tenancyConfig), ConfigModule.forFeature(agentSessionConfig), ConfigModule.forFeature(secretSealingConfig)],
  controllers: [OAuthMetadataController, OAuthAuthorizeController, OAuthTokenController, McpAuthorizationTransactionsController, McpSigningKeysController, OwnMcpGrantsController],
  providers: [
    {
      provide: MCP_OAUTH_METADATA_RATE_LIMITER,
      useFactory: (windows: Model<RateLimitWindowDoc>, clock: Clock): RateLimiter => new MongoRateLimiter(windows, clock, OAUTH_METADATA_RATE_LIMIT),
      inject: [MCP_RATE_LIMIT_WINDOW_MODEL, CLOCK],
    },
    {
      provide: MCP_OAUTH_ADDRESS_RATE_LIMITER,
      useFactory: (windows: Model<RateLimitWindowDoc>, clock: Clock): RateLimiter => new MongoRateLimiter(windows, clock, OAUTH_ADDRESS_RATE_LIMIT),
      inject: [MCP_RATE_LIMIT_WINDOW_MODEL, CLOCK],
    },
    {
      provide: HostMcpOrganizations,
      useFactory: (tenancy: TenancyConfig, config: ConfigType<typeof mcpAuthorizationConfig>, organizations: OrganizationsBySlug, requestTenant: RequestTenant) =>
        new HostMcpOrganizations(
          tenancy.mode === TenancyMode.HOSTED
            ? { mode: 'hosted', ...(tenancy.panelBaseUrl !== undefined && { panelBaseUrl: tenancy.panelBaseUrl }) }
            : { mode: 'single', ...(config.publicUrl !== undefined && { publicUrl: config.publicUrl }) },
          organizations,
          requestTenant,
        ),
      inject: [tenancyConfig.KEY, mcpAuthorizationConfig.KEY, ORGANIZATIONS_BY_SLUG, REQUEST_TENANT],
    },
    // The transactions live in the directory database: the panel's calls name no organization, the transaction does (ADR-0030 §3).
    {
      provide: MCP_AUTHORIZATION_TRANSACTION_MODEL,
      useFactory: (directory: Connection) => directory.model<McpAuthorizationTransactionDoc>('McpAuthorizationTransaction', McpAuthorizationTransactionSchema),
      inject: [DIRECTORY_CONNECTION],
    },
    // ADR-0103 §3, §7: one grant per agent and client, with its refresh token, among each organization's collections.
    { provide: MCP_GRANT_MODEL, useFactory: (models: TenantModels) => models.model<McpGrantDoc>('McpGrant', McpGrantSchema), inject: [TENANT_MODELS] },
    {
      provide: MCP_GRANT_REPOSITORY,
      useFactory: (model: Model<McpGrantDoc>, writer: AggregateWriter, tenantContext: TenantContext): McpGrantRepository => new MongoMcpGrantRepository(new TenantScopedCollection(model, tenantContext), writer),
      inject: [MCP_GRANT_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    McpEventRegistration,
    // ADR-0103 §7: «IAs conectadas», the agent's own grants.
    { provide: ListOwnMcpGrants, useFactory: (grants: McpGrantRepository, clock: Clock) => new ListOwnMcpGrants(grants, clock), inject: [MCP_GRANT_REPOSITORY, CLOCK] },
    { provide: RevokeOwnMcpGrant, useFactory: (grants: McpGrantRepository, contexts: DomainContextFactory) => new RevokeOwnMcpGrant(grants, contexts), inject: [MCP_GRANT_REPOSITORY, DOMAIN_CONTEXT_FACTORY] },
    // ADR-0103 §3 (Firma), decided 2026-11-07: a TENANT_ADMIN rotates the organization's key ring, audited.
    {
      provide: RotateMcpSigningKey,
      useFactory: (keys: McpSigningKeys, events: EventRecorder, uow: UnitOfWork, contexts: DomainContextFactory) => new RotateMcpSigningKey(keys, events, uow, contexts),
      inject: [McpSigningKeys, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: MCP_TOKEN_RATE_LIMITER,
      useFactory: (windows: Model<RateLimitWindowDoc>, clock: Clock): RateLimiter => new MongoRateLimiter(windows, clock, OAUTH_TOKEN_RATE_LIMIT),
      inject: [MCP_RATE_LIMIT_WINDOW_MODEL, CLOCK],
    },
    {
      provide: McpTokenEndpoint,
      useFactory: (
        codeModel: Model<McpAuthorizationCodeDoc>,
        tenantContext: TenantContext,
        grants: McpGrantRepository,
        clients: McpClientSwitch,
        providers: AgentIdentityProviderRepository,
        agents: AgentByIdentityQuery,
        tokens: McpAccessTokenSigner & McpAccessTokenVerifier,
        limiter: RateLimiter,
        contexts: DomainContextFactory,
        session: ConfigType<typeof agentSessionConfig>,
        config: ConfigType<typeof mcpAuthorizationConfig>,
        sealing: SecretSealingConfig,
      ) =>
        new McpTokenEndpoint({
          codes: new MongoMcpAuthorizationCodeStore(new TenantScopedCollection(codeModel, tenantContext)),
          grants,
          refreshTokens: mcpRefreshTokensOf(session, sealing),
          digestOf: (value) => new CryptoMcpOAuthSecrets().digestOf(value),
          clients: { isEnabled: (client) => clients.isEnabled(client) },
          standing: {
            providerUsable: async (slug) => (await providers.findBySlug(slug)).match({ Some: (provider) => provider.isUsable(), None: () => false }),
            agentHolds: async (agentId, provider, subject) => (await agents.findActive(provider, subject)).match({ Some: (access) => access.agentId === agentId, None: () => false }),
          },
          signer: tokens,
          verifier: tokens,
          limiter,
          contexts,
          logger: new NestAppLogger('McpTokenEndpoint'),
          ...(config.claudeClientId !== undefined && { preRegisteredClaudeClientId: config.claudeClientId }),
        }),
      inject: [
        MCP_AUTHORIZATION_CODE_MODEL, TENANT_CONTEXT, MCP_GRANT_REPOSITORY, McpClientSwitch, AGENT_IDENTITY_PROVIDER_REPOSITORY, AGENT_BY_IDENTITY_QUERY, MCP_ACCESS_TOKENS,
        MCP_TOKEN_RATE_LIMITER, DOMAIN_CONTEXT_FACTORY, agentSessionConfig.KEY, mcpAuthorizationConfig.KEY, secretSealingConfig.KEY,
      ],
    },
    { provide: MCP_AUTHORIZATION_CODE_MODEL, useFactory: (models: TenantModels) => models.model<McpAuthorizationCodeDoc>('McpAuthorizationCode', McpAuthorizationCodeSchema), inject: [TENANT_MODELS] },
    {
      provide: McpAuthorization,
      useFactory: (
        transactionModel: Model<McpAuthorizationTransactionDoc>,
        codeModel: Model<McpAuthorizationCodeDoc>,
        tenantContext: TenantContext,
        clients: McpClientSwitch,
        resolver: TenantResolver,
        start: StartOidcSignIn,
        complete: CompleteOidcSignIn,
        bridge: IdentifyBridgeAgent,
        agents: AgentActors,
        agentNames: AgentDirectory,
        tenants: TenantRepository,
        clock: Clock,
        config: ConfigType<typeof mcpAuthorizationConfig>,
      ) => {
        const transactions: McpAuthorizationTransactionStore = new MongoMcpAuthorizationTransactionStore(transactionModel);
        const codes: McpAuthorizationCodeStore = new MongoMcpAuthorizationCodeStore(new TenantScopedCollection(codeModel, tenantContext));
        return new McpAuthorization({
          transactions,
          codes,
          secrets: new CryptoMcpOAuthSecrets(),
          clients: { isEnabled: (client) => clients.isEnabled(client) },
          tenants: { enter: async (tenantId) => (await resolver.stampFromSignInAttempt(tenantId)).isSome() },
          signIn: new IdentityAgentSignIn(start, complete, bridge),
          agents,
          directory: {
            agentDisplayName: async (agentId) => (await agentNames.displayNameOf(agentId)).match({ Some: (name): string | undefined => name, None: () => undefined }),
            organizationName: async (tenantId) => (await tenants.findById(tenantId)).match({ Some: (tenant): string | undefined => tenant.name, None: () => undefined }),
          },
          clock,
          ...(config.claudeClientId !== undefined && { preRegisteredClaudeClientId: config.claudeClientId }),
        });
      },
      inject: [
        MCP_AUTHORIZATION_TRANSACTION_MODEL, MCP_AUTHORIZATION_CODE_MODEL, TENANT_CONTEXT, McpClientSwitch, TENANT_RESOLVER, StartOidcSignIn, CompleteOidcSignIn, IdentifyBridgeAgent, AGENT_ACTORS,
        TICKET_AGENT_DIRECTORY, TENANT_REPOSITORY, CLOCK, mcpAuthorizationConfig.KEY,
      ],
    },
  ],
  exports: [MCP_AUTHORIZATION_CODE_MODEL, MCP_GRANT_REPOSITORY, HostMcpOrganizations],
})
export class McpAuthorizationModule {}
