import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { McpGrant, McpGrantRevocationReason } from './mcp-grant.js';
import type { McpOAuthClientId } from './mcp-oauth-clients.js';

/** The MCP grants of the organization of the context (ADR-0103 §3, §7). */
export interface McpGrantRepository {
  findById(grantId: string): Promise<Option<McpGrant>>;
  /** The grant whose current OR retired refresh token has this hash (256-bit secrets do not repeat: at most one). */
  findByTokenHash(hash: string): Promise<Option<McpGrant>>;
  /** The agent's grant for a client that was not revoked (expired included): at most one, the unique index says so. */
  findUnrevoked(agentId: string, mcpClient: McpOAuthClientId): Promise<Option<McpGrant>>;
  /** The agent's grants that were not revoked (expired included), newest first: one per client at most, so the list is short («IAs conectadas», ADR-0103 §7). */
  listUnrevokedOf(agentId: string): Promise<McpGrant[]>;
  /**
   * Aggregate + outbox rows in one transaction, on the version it was loaded with: of two concurrent changes exactly one wins and the other gets
   * `Err(ConcurrencyError)` and reloads. A second unrevoked grant of the same agent and client is a `ConcurrencyError` too (someone authorized it first). `Err`
   * means nothing was written; an unknown outcome throws.
   */
  save(grant: McpGrant): Promise<Result<void, ConcurrencyError>>;
  /**
   * Keeps a NEW grant and, in the same unit of work, the grant it replaces (revoked by the caller, ADR-0103 §3: one per agent and client): both are written or
   * neither is, so a lost race never leaves the agent without the previous grant nor with two. `Err(ConcurrencyError)` when either lost a race: reload and decide again.
   */
  issue(grant: McpGrant, replacing: Option<McpGrant>): Promise<Result<void, ConcurrencyError>>;
  /**
   * Revokes at once every unrevoked grant that matches (a client of `mcpClients`, or the provider they were authorized with) and records the revocation event of
   * each, in one unit of work. Answers how many. `Err(ConcurrencyError)` when the write revoked another number than was read: nothing is recorded, run it again.
   */
  revokeUnrevoked(match: { readonly mcpClient: McpOAuthClientId } | { readonly provider: string }, reason: McpGrantRevocationReason, ctx: DomainContext): Promise<Result<number, ConcurrencyError>>;
}
