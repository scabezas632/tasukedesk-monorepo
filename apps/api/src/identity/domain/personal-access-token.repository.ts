import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { PersonalAccessToken } from './personal-access-token.js';

export interface PersonalAccessTokenRepository {
  findById(id: string): Promise<Option<PersonalAccessToken>>;
  /** The lookup of every authenticated request: the prefix is unique and indexed. */
  findByPrefix(prefix: string): Promise<Option<PersonalAccessToken>>;
  /** Aggregate + outbox rows + the global directory entry of a new token, one transaction. It never touches `lastUsedAt`. */
  save(token: PersonalAccessToken): Promise<Result<void, ConcurrencyError>>;
  /** How many tokens of the agent are usable at `now`: not revoked and not expired. The limit per agent is checked against it. */
  countActiveOfAgent(agentId: string, now: Date): Promise<number>;
  /** Every token of the agent that is not revoked yet (expired ones included), for the deactivation to revoke them (ADR-0131 §6). */
  findUnrevokedOfAgent(agentId: string): Promise<PersonalAccessToken[]>;
  /**
   * Moves `lastUsedAt` to `at`, only while it is empty or not newer than `olderThan` (so concurrent instances write once per interval, not once each). It is not an
   * aggregate change: no version bump and no event, so a use never makes a concurrent revocation fail with a stale version.
   */
  touchLastUsed(id: string, at: Date, olderThan: Date): Promise<void>;
}
