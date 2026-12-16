import type { McpActionLimitSetting } from '../../../installation/application/mcp-action-limit.js';
import type { RateLimitDecision, RateLimiter } from '../../../shared/application/rate-limiter.js';
import type { MongoRateLimiterOptions } from '../../../shared/infrastructure/mongo-rate-limiter.js';
import type { McpActionAgent, McpActionRateLimit } from '../../application/ports/mcp-action-rate-limit.js';

/** ADR-0156 §10: the window of the modifications an agent makes through MCP clients, one hour. */
export const MCP_ACTION_LIMIT_WINDOW_SECONDS = 3600;

/**
 * ADR-0156 §10: the hourly limit of the modifications of an agent counted in Mongo like the reply limit (`rate_limit_windows`), under its own key so that classifying
 * tickets never spends the replies. The limit is the organization's setting, read on every call, so the limiter is built per call: a change applies from the next call, and
 * what was counted this hour keeps counting. The module hands in how to build a `MongoRateLimiter` over the windows (ADR-0030).
 */
export class MongoMcpActionRateLimit implements McpActionRateLimit {
  constructor(
    private readonly limiterFor: (options: MongoRateLimiterOptions) => RateLimiter,
    private readonly setting: Pick<McpActionLimitSetting, 'perHour'>,
  ) {}

  async consume(agent: McpActionAgent): Promise<RateLimitDecision> {
    return (await this.limiter()).consume(keyOf(agent));
  }

  async refund(agent: McpActionAgent): Promise<void> {
    await (await this.limiter()).refund(keyOf(agent));
  }

  private async limiter(): Promise<RateLimiter> {
    return this.limiterFor({ name: 'mcp-action', limit: await this.setting.perHour(), windowSeconds: MCP_ACTION_LIMIT_WINDOW_SECONDS });
  }
}

const keyOf = (agent: McpActionAgent): string => `mcp-action:${agent.tenantId}:${agent.agentId}`;
