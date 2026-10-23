import type { Option } from '../../../shared/kernel/result.js';
import type { ZendeskImportRunSnapshot } from '../../domain/zendesk-import-run.js';

/** The runs of the organization of the context as the panel lists them (ADR-0079 §5), kept as history once finished. */
export interface ZendeskImportRunReader {
  /** Up to `limit` runs, newest first (by id: UUIDv7 is the order they were queued), older than `before` when given. */
  list(before: string | undefined, limit: number): Promise<readonly ZendeskImportRunSnapshot[]>;
  /** The newest run, whatever its state. */
  latest(): Promise<Option<ZendeskImportRunSnapshot>>;
  /**
   * The newest import (not a preview) that completed with no failed ticket and saved a cursor: the cutover pass resumes from it (ADR-0079 §6), as the command
   * resumes from its state file. Only one with the same `includeClosed`: a pass without closed tickets skipped the closed ones before its cursor.
   */
  lastCompleteImport(includeClosed: boolean): Promise<Option<ZendeskImportRunSnapshot>>;
  /** The ids of the runs that finished before `cutoff` (their items are due for deletion, ADR-0079 §7). */
  finishedBefore(cutoff: Date): Promise<readonly string[]>;
}
