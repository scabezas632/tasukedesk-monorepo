import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { ZendeskImportRunAlreadyActiveError } from './zendesk-import.errors.js';
import type { ZendeskImportRun } from './zendesk-import-run.js';

/** The `zendesk_import_runs` collection (ADR-0079 §4): the runs of the organization of the context, kept as history once finished. */
export interface ZendeskImportRunRepository {
  findById(id: string): Promise<Option<ZendeskImportRun>>;
  /** The run of the organization that is queued or running, if any (there is at most one). */
  findActive(): Promise<Option<ZendeskImportRun>>;
  /**
   * Writes the run with its events (ADR-0021), conditional on the version it was loaded with: a stale write is `Err(ConcurrencyError)`. A run that would be a
   * second active one of the organization is `Err(ZendeskImportRunAlreadyActiveError)` (a unique partial index, the race-free check). Neither writes anything.
   */
  save(run: ZendeskImportRun): Promise<Result<void, ConcurrencyError | ZendeskImportRunAlreadyActiveError>>;
}
