import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { ApiKey } from './api-key.js';

export interface ApiKeyRepository {
  findById(id: string): Promise<Option<ApiKey>>;
  /** The lookup of every authenticated request: the prefix is unique and indexed. */
  findByPrefix(prefix: string): Promise<Option<ApiKey>>;
  /** Aggregate + outbox rows, one transaction. It never touches `lastUsedAt`. */
  save(key: ApiKey): Promise<Result<void, ConcurrencyError>>;
  /**
   * Moves `lastUsedAt` to `at`, only while it is empty or not newer than `olderThan` (so concurrent instances
   * write once per interval, not once each). It is not an aggregate change: no version bump and no event, so a
   * use never makes a concurrent revocation fail with a stale version.
   */
  touchLastUsed(id: string, at: Date, olderThan: Date): Promise<void>;
}
