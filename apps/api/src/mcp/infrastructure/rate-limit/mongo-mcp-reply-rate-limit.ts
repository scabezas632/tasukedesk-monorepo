import type { Model } from 'mongoose';
import type { McpReplyLimitSetting } from '../../../installation/application/mcp-reply-limit.js';
import type { RateLimitDecision } from '../../../shared/application/rate-limiter.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { MongoRateLimiter } from '../../../shared/infrastructure/mongo-rate-limiter.js';
import type { RateLimitWindowDoc } from '../../../shared/infrastructure/mongo-rate-limiter.js';
import type { McpReplyAgent, McpReplyRateLimit } from '../../application/ports/mcp-reply-rate-limit.js';

/** ADR-0153 §7: the window of the replies an agent sends through MCP clients, one hour. */
export const MCP_REPLY_LIMIT_WINDOW_SECONDS = 3600;

/**
 * ADR-0153 §7, ADR-0103 §8: the hourly reply limit of an agent counted in Mongo like the other MCP limits (`rate_limit_windows`), summed across clients. The limit is the
 * organization's setting, read on every call, so the limiter is built per call: a change applies from the next call, and the replies already counted this hour keep counting.
 */
export class MongoMcpReplyRateLimit implements McpReplyRateLimit {
  constructor(
    private readonly windows: Model<RateLimitWindowDoc>,
    private readonly clock: Clock,
    private readonly setting: Pick<McpReplyLimitSetting, 'perHour'>,
  ) {}

  async consume(agent: McpReplyAgent): Promise<RateLimitDecision> {
    return (await this.limiter()).consume(keyOf(agent));
  }

  async refund(agent: McpReplyAgent): Promise<void> {
    await (await this.limiter()).refund(keyOf(agent));
  }

  private async limiter(): Promise<MongoRateLimiter> {
    return new MongoRateLimiter(this.windows, this.clock, { name: 'mcp-reply', limit: await this.setting.perHour(), windowSeconds: MCP_REPLY_LIMIT_WINDOW_SECONDS });
  }
}

const keyOf = (agent: McpReplyAgent): string => `mcp-reply:${agent.tenantId}:${agent.agentId}`;
