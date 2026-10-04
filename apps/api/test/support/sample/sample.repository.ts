import type { ConcurrencyError } from '../../../src/shared/kernel/domain-error.js';
import type { Option, Result } from '../../../src/shared/kernel/result.js';
import type { Sample } from './sample.js';

export interface SampleRepository {
  findById(id: string): Promise<Option<Sample>>;
  /** Aggregate + outbox rows in one transaction; Err on a stale version. */
  save(sample: Sample): Promise<Result<void, ConcurrencyError>>;
}
