import { Module } from '@nestjs/common';
import type { Model } from 'mongoose';
import type { AgentIdentityProviderRepository } from '../identity/domain/agent-identity-provider.repository.js';
import { IdentityModule } from '../identity/identity.module.js';
import { AGENT_ACTORS, AGENT_IDENTITY_PROVIDER_REPOSITORY } from '../identity/identity.tokens.js';
import { McpClientSwitch } from '../installation/application/mcp-clients.js';
import { IntegrationSettingsModule } from '../installation/integration-settings.module.js';
import type { AgentActors } from '../shared/application/agent-actors.js';
import type { RateLimiter } from '../shared/application/rate-limiter.js';
import { MongoRateLimiter } from '../shared/infrastructure/mongo-rate-limiter.js';
import type { RateLimitWindowDoc } from '../shared/infrastructure/mongo-rate-limiter.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import type { Clock } from '../shared/kernel/clock.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK } from '../shared/shared.tokens.js';
import type { McpAccessTokenVerifier } from './application/ports/mcp-access-tokens.js';
import type { McpGrantRepository } from './domain/mcp-grant.repository.js';
import { HostMcpOrganizations } from './infrastructure/http/host-mcp-organizations.js';
import { JsonRpcExceptionFilter } from './infrastructure/http/json-rpc-exception.filter.js';
import { OAuthMcpController } from './infrastructure/http/oauth-mcp.controller.js';
import { McpOAuthGate } from './infrastructure/oauth/mcp-oauth-gate.js';
import type { McpToolServer } from './infrastructure/protocol/mcp-server.js';
import { McpAuthorizationModule } from './mcp-authorization.module.js';
import { McpModule } from './mcp.module.js';
import { McpRateLimitsModule } from './mcp-rate-limits.module.js';
import { MCP_ACCESS_TOKENS, MCP_GRANT_REPOSITORY, MCP_OAUTH_GATE, MCP_OAUTH_GATE_RATE_LIMITER, MCP_RATE_LIMIT_WINDOW_MODEL, MCP_TOOL_SERVER } from './mcp.tokens.js';

/**
 * ADR-0103 §8: the per-agent budget of `POST /v1/mcp` (the ADR gives no number). The same as the Slackbot gate's: a question is a few requests (tools/list,
 * tools/call), so 60 a minute lets an agent ask many in a row and stops a runaway loop. Shared by every replica (Mongo).
 */
export const MCP_OAUTH_GATE_RATE_LIMIT = { name: 'mcp-oauth-gate', limit: 60, windowSeconds: 60 } as const;

/**
 * ADR-0103 §1, §3, §4, §8 (slice 3c): the OAuth gate `POST /v1/mcp` in front of the common tool layer (`McpModule`), for Claude and the clients of the closed
 * list. It verifies the MCP access tokens of the authorization server (`McpAuthorizationModule`) and reloads, on every call, the grant, the client, the provider
 * and the agent.
 */
@Module({
  imports: [SharedModule, McpModule, McpAuthorizationModule, McpRateLimitsModule, IntegrationSettingsModule, IdentityModule],
  controllers: [OAuthMcpController],
  providers: [
    JsonRpcExceptionFilter,
    {
      provide: MCP_OAUTH_GATE_RATE_LIMITER,
      useFactory: (windows: Model<RateLimitWindowDoc>, clock: Clock): RateLimiter => new MongoRateLimiter(windows, clock, MCP_OAUTH_GATE_RATE_LIMIT),
      inject: [MCP_RATE_LIMIT_WINDOW_MODEL, CLOCK],
    },
    {
      provide: MCP_OAUTH_GATE,
      useFactory: (
        organizations: HostMcpOrganizations,
        verifier: McpAccessTokenVerifier,
        grants: McpGrantRepository,
        clients: McpClientSwitch,
        providers: AgentIdentityProviderRepository,
        agents: AgentActors,
        limiter: RateLimiter,
        clock: Clock,
        tools: McpToolServer,
      ): McpOAuthGate =>
        new McpOAuthGate({
          organizations,
          verifier,
          grants,
          clients: { isEnabled: (client) => clients.isEnabled(client) },
          providerUsable: async (slug) => (await providers.findBySlug(slug)).match({ Some: (provider) => provider.isUsable(), None: () => false }),
          actorOf: async (tenantId, agentId) => (await agents.actorOf(tenantId, agentId)).match({ Some: (actor): typeof actor | undefined => actor, None: () => undefined }),
          scopesRequiredBy: (text) => tools.scopesRequiredBy(text),
          limiter,
          clock,
          logger: new NestAppLogger('McpOAuth'),
        }),
      inject: [HostMcpOrganizations, MCP_ACCESS_TOKENS, MCP_GRANT_REPOSITORY, McpClientSwitch, AGENT_IDENTITY_PROVIDER_REPOSITORY, AGENT_ACTORS, MCP_OAUTH_GATE_RATE_LIMITER, CLOCK, MCP_TOOL_SERVER],
    },
  ],
})
export class McpOAuthGateModule {}
