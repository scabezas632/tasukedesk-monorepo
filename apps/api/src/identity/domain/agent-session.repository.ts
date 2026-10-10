import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { AgentSession } from './agent-session.js';

export interface AgentSessionRepository {
  /** The session whose current OR retired token has this hash. Hashes of 256-bit secrets do not repeat, so it is at most one. */
  findByTokenHash(hash: string): Promise<Option<AgentSession>>;
  /** The sessions of an agent that were not revoked (expired ones included: they are revoked or purged, not guessed). Read inside the unit of work that deactivates the agent. */
  findActiveByAgent(agentId: string): Promise<AgentSession[]>;
  /** The sessions opened through a provider (its slug) that were not revoked: read inside the unit of work that disables or deletes the provider (ADR-0046 §12). */
  findActiveByProvider(provider: string): Promise<AgentSession[]>;
  /**
   * Aggregate + outbox rows, one transaction, on the version the session was loaded with: of two concurrent changes (two refreshes with one token, a refresh and a revocation)
   * exactly one wins and the other gets `Err(ConcurrencyError)` and must reload.
   *
   * Contract for every adapter: `Err` means NOTHING was written (a refused version check or a duplicate key); a write that may have been committed but whose outcome is unknown (a lost
   * connection at commit, a timeout) THROWS. `OpenAgentSession` gives the provider token back on an `Err` and keeps it burned on a throw, so mapping an unsure outcome to `Err` would let
   * the same token open a second session.
   */
  save(session: AgentSession): Promise<Result<void, ConcurrencyError>>;
}
