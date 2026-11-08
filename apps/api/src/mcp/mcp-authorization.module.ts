import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import type { Connection, Model } from 'mongoose';
import { CompleteOidcSignIn } from '../identity/application/complete-oidc-sign-in.js';
import { StartOidcSignIn } from '../identity/application/start-oidc-sign-in.js';
import { IdentityModule } from '../identity/identity.module.js';
import { AGENT_ACTORS, TICKET_AGENT_DIRECTORY } from '../identity/identity.tokens.js';
import { McpClientSwitch } from '../installation/application/mcp-clients.js';
import { IntegrationSettingsModule } from '../installation/integration-settings.module.js';
import type { AgentActors } from '../shared/application/agent-actors.js';
import type { RateLimiter } from '../shared/application/rate-limiter.js';
import { ORGANIZATIONS_BY_SLUG, TENANT_RESOLVER } from '../shared/infrastructure/directory/directory.tokens.js';
import { InMemoryRateLimiter } from '../shared/infrastructure/in-memory-rate-limiter.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { DIRECTORY_CONNECTION, TENANT_MODELS } from '../shared/infrastructure/persistence/persistence.tokens.js';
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
import { CLOCK } from '../shared/shared.tokens.js';
import type { TenantRepository } from '../tenancy/domain/tenant.repository.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { TENANT_REPOSITORY } from '../tenancy/tenancy.tokens.js';
import type { AgentDirectory } from '../ticketing/application/ports/agent.directory.js';
import { McpAuthorization } from './application/mcp-authorization.js';
import type { McpAuthorizationCodeStore, McpAuthorizationTransactionStore } from './application/ports/mcp-authorization.js';
import { HostMcpOrganizations } from './infrastructure/http/host-mcp-organizations.js';
import { McpAuthorizationTransactionsController, OAuthAuthorizeController, OAuthMetadataController } from './infrastructure/http/oauth-authorization.controller.js';
import { CryptoMcpOAuthSecrets, IdentityAgentSignIn } from './infrastructure/identity-agent-sign-in.js';
import { mcpAuthorizationConfig } from './infrastructure/mcp-authorization.config.js';
import { McpAuthorizationCodeSchema, McpAuthorizationTransactionSchema } from './infrastructure/persistence/mcp-authorization.schema.js';
import type { McpAuthorizationCodeDoc, McpAuthorizationTransactionDoc } from './infrastructure/persistence/mcp-authorization.schema.js';
import { MongoMcpAuthorizationCodeStore, MongoMcpAuthorizationTransactionStore } from './infrastructure/persistence/mongo-mcp-authorization.stores.js';
import { McpModule } from './mcp.module.js';
import { MCP_AUTHORIZATION_CODE_MODEL, MCP_AUTHORIZATION_TRANSACTION_MODEL, MCP_OAUTH_ADDRESS_RATE_LIMITER } from './mcp.tokens.js';

/**
 * ADR-0103 §8: the budget of each client address at `/v1/oauth/authorize` and the metadata. A person connects an AI client a few times a day; 60 a minute stops a
 * flood. Per address only there: the token endpoint counts per client and agent. In this process until the shared Mongo limiter replaces it.
 */
const OAUTH_ADDRESS_RATE_LIMIT = { limit: 60, windowSeconds: 60, maxKeys: 10_000 } as const;

/**
 * ADR-0103 §2-§5, §7-§9 (slice 3b): Tasuke as the OAuth 2.1 authorization server of the MCP. The metadata at the root, `/v1/oauth/authorize`, and the API of
 * the panel's sign-in and consent screens. The token endpoint, grants and refresh tokens follow (T3b-1 b).
 */
@Module({
  imports: [SharedModule, MongoModule, TenancyModule, McpModule, IdentityModule, IntegrationSettingsModule, ConfigModule.forFeature(mcpAuthorizationConfig), ConfigModule.forFeature(tenancyConfig)],
  controllers: [OAuthMetadataController, OAuthAuthorizeController, McpAuthorizationTransactionsController],
  providers: [
    { provide: MCP_OAUTH_ADDRESS_RATE_LIMITER, useFactory: (clock: Clock): RateLimiter => new InMemoryRateLimiter(clock, OAUTH_ADDRESS_RATE_LIMIT), inject: [CLOCK] },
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
          signIn: new IdentityAgentSignIn(start, complete),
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
        MCP_AUTHORIZATION_TRANSACTION_MODEL, MCP_AUTHORIZATION_CODE_MODEL, TENANT_CONTEXT, McpClientSwitch, TENANT_RESOLVER, StartOidcSignIn, CompleteOidcSignIn, AGENT_ACTORS,
        TICKET_AGENT_DIRECTORY, TENANT_REPOSITORY, CLOCK, mcpAuthorizationConfig.KEY,
      ],
    },
  ],
  exports: [MCP_AUTHORIZATION_CODE_MODEL, HostMcpOrganizations],
})
export class McpAuthorizationModule {}
