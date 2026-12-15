import type { RateLimitDecision } from '../../../shared/application/rate-limiter.js';

/** Whose replies are counted: an agent of the organization, whatever the client that writes them (ADR-0153 §7). */
export interface McpReplyAgent {
  readonly tenantId: string;
  readonly agentId: string;
}

/**
 * ADR-0153 §7: the application port of the replies an agent may send per hour through MCP clients, summed across clients, apart from the 60 calls per minute of the
 * gate. The limit is the organization's setting, read on every call: a change applies from the next one.
 */
export interface McpReplyRateLimit {
  /** Counts one reply of the agent and says whether it may go on. */
  consume(agent: McpReplyAgent): Promise<RateLimitDecision>;
  /** Gives back the unit a refused reply spent. */
  refund(agent: McpReplyAgent): Promise<void>;
}
