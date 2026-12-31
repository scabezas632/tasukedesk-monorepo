import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { PersonalDataRequest } from './personal-data-request.js';

export interface PersonalDataRequestRepository {
  findById(id: string): Promise<Option<PersonalDataRequest>>;
  /** The number after the last one of the organization. Two at the same time get the same one, and only the first is saved. */
  nextSequence(): Promise<number>;
  /** Aggregate + outbox rows, one transaction. `Err(ConcurrencyError)` on a stale write, or when its number was taken meanwhile. */
  save(request: PersonalDataRequest): Promise<Result<void, ConcurrencyError>>;
}
