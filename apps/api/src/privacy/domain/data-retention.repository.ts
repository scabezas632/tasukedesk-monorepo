import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import type { DataRetention } from './data-retention.js';

export interface DataRetentionRepository {
  /** That of the organization in progress; the proposed one, of version 0, when nobody saved it. */
  current(): Promise<DataRetention>;
  /** Aggregate + outbox rows, one transaction. `Err(ConcurrencyError)` on a stale write. */
  save(retention: DataRetention): Promise<Result<void, ConcurrencyError>>;
}
