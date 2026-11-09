import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { IdentityModule } from '../identity/identity.module.js';
import { AGENT_ACTORS } from '../identity/identity.tokens.js';
import { McpClientSwitch } from '../installation/application/mcp-clients.js';
import { IntegrationSettingsModule } from '../installation/integration-settings.module.js';
import type { AgentActors } from '../shared/application/agent-actors.js';
import type { RateLimiter } from '../shared/application/rate-limiter.js';
import type { Model } from 'mongoose';
import { MongoRateLimiter } from '../shared/infrastructure/mongo-rate-limiter.js';
import type { RateLimitWindowDoc } from '../shared/infrastructure/mongo-rate-limiter.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { DEFAULT_TENANT_ID } from '../shared/infrastructure/tenancy/default-tenant.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { Clock } from '../shared/kernel/clock.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK } from '../shared/shared.tokens.js';
import { SlackUserDirectory } from '../slack/application/slack-user-directory.js';
import type { InstallationSlackApp } from '../slack/infrastructure/installation-slack-app.js';
import { slackInboundCopyOf } from '../slack/infrastructure/inbound/slack-inbound-copy.js';
import { slackConfig } from '../slack/infrastructure/slack.config.js';
import { SlackModule } from '../slack/slack.module.js';
import { INSTALLATION_SLACK_APP } from '../slack/slack.tokens.js';
import { SlackbotMcpController } from './infrastructure/http/slackbot-mcp.controller.js';
import { JsonRpcExceptionFilter } from './infrastructure/http/json-rpc-exception.filter.js';
import { SlackbotGate } from './infrastructure/slack/slackbot-gate.js';
import { McpModule } from './mcp.module.js';
import { McpAuthorizationModule } from './mcp-authorization.module.js';
import { MCP_RATE_LIMIT_WINDOW_MODEL, MCP_SLACK_RATE_LIMITER, SLACKBOT_GATE } from './mcp.tokens.js';

/**
 * ADR-0103 §8: the per-agent budget of the Slackbot gate. Slackbot sends a few requests per question (initialize, tools/list, tools/call): 60 a minute lets an
 * agent ask many questions in a row and stops a runaway loop. Shared by every replica (Mongo, ADR-0103 §8).
 */
export const SLACKBOT_RATE_LIMIT = { name: 'mcp-slackbot', limit: 60, windowSeconds: 60 } as const;

/**
 * ADR-0103 §1 slice 2, ADR-0077 §4-§5: Slackbot's gate, `POST /v1/mcp/slack`, in front of the common tool layer (`McpModule`). Slack exists only in single
 * mode (ADR-0054 §7), whose installation serves the default organization, so the verified workspace is that organization's (ADR-0077 §9); in hosted mode no
 * Slack app is ever connected and the gate stays closed.
 */
@Module({
  imports: [SharedModule, McpModule, McpAuthorizationModule, SlackModule, IntegrationSettingsModule, IdentityModule, ConfigModule.forFeature(slackConfig)],
  controllers: [SlackbotMcpController],
  providers: [
    JsonRpcExceptionFilter,
    {
      provide: MCP_SLACK_RATE_LIMITER,
      useFactory: (windows: Model<RateLimitWindowDoc>, clock: Clock): RateLimiter => new MongoRateLimiter(windows, clock, SLACKBOT_RATE_LIMIT),
      inject: [MCP_RATE_LIMIT_WINDOW_MODEL, CLOCK],
    },
    {
      provide: SLACKBOT_GATE,
      useFactory: (
        app: InstallationSlackApp,
        tenants: TenantContext,
        clients: McpClientSwitch,
        users: SlackUserDirectory,
        agents: AgentActors,
        limiter: RateLimiter,
        clock: Clock,
        config: ConfigType<typeof slackConfig>,
      ): SlackbotGate =>
        new SlackbotGate({
          installation: () => {
            const credentials = app.slackbot();
            return credentials === undefined ? undefined : { tenantId: DEFAULT_TENANT_ID, ...credentials };
          },
          enter: (tenantId) => tenants.set(tenantId),
          enabled: () => clients.isEnabled('slackbot'),
          actorOf: async (tenantId, slackUserId) => {
            const agentId = await users.agentIdOf(tenantId, slackUserId);
            if (agentId === null) return undefined;
            const actor = await agents.actorOf(tenantId, agentId);
            return actor.isSome() ? actor.unwrap() : undefined;
          },
          limiter,
          clock,
          logger: new NestAppLogger('McpSlack'),
          unmappedText: slackInboundCopyOf(config.locale).unmapped,
          panelUrl: config.panelUrl,
        }),
      inject: [INSTALLATION_SLACK_APP, TENANT_CONTEXT, McpClientSwitch, SlackUserDirectory, AGENT_ACTORS, MCP_SLACK_RATE_LIMITER, CLOCK, slackConfig.KEY],
    },
  ],
})
export class SlackbotMcpModule {}
