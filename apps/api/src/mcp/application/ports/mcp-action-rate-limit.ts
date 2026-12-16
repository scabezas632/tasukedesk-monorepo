import type { RateLimitDecision } from '../../../shared/application/rate-limiter.js';

/** Whose modifications are counted: an agent of the organization, whatever the client or the group of the action (ADR-0156 §10). */
export interface McpActionAgent {
  readonly tenantId: string;
  readonly agentId: string;
}

/**
 * ADR-0156 §10: the application port of the modifications an agent may make per hour through MCP clients, summed across the four groups and all clients, apart from the
 * replies of ADR-0153 §7 and the 60 calls per minute of the gate. The limit is the organization's setting, read on every call: a change applies from the next one.
 */
export interface McpActionRateLimit {
  /** Counts one modification of the agent and says whether it may go on. */
  consume(agent: McpActionAgent): Promise<RateLimitDecision>;
  /** Gives back the unit of a call that applied no change. */
  refund(agent: McpActionAgent): Promise<void>;
}
