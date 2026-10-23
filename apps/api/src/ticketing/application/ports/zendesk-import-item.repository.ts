import type { ImportAttachmentSkipReason } from '../import-historical-ticket.js';
import type { ZendeskImportItemOutcome } from '../../domain/zendesk-import-run.js';

/** A file of an imported ticket that was not brought (ADR-0078 §8): the comment it belonged to, its name and why. PERSONAL DATA: the file name. */
export interface ZendeskImportSkippedAttachment {
  readonly commentId: string;
  readonly fileName: string;
  readonly reason: ImportAttachmentSkipReason;
}

/** What the import phase found for one item: its outcome and the facts the report shows (ids, codes and counts; ADR-0079 §5). */
export interface ZendeskImportItemResult {
  readonly outcome: Exclude<ZendeskImportItemOutcome, 'pending'>;
  /** The Tasuke number of the ticket, when there is one. */
  readonly number?: string;
  /** Comments written (or that would be). */
  readonly comments?: number;
  /** The reason code of a skipped, rejected or left out item. */
  readonly reason?: string;
  /** The field a rejection names. */
  readonly field?: string;
  /** The code of a failure: a domain error's code, never its message. */
  readonly error?: string;
  readonly sideConversations?: number;
  readonly attachmentsSkipped?: readonly ZendeskImportSkippedAttachment[];
}

/** One ticket of the export, as the collection phase stores it: only what ordering and the report need (ADR-0079 §4), never its content. */
export interface CollectedZendeskTicket {
  /** The Zendesk id: digits only. */
  readonly zendeskId: string;
  readonly createdAt: Date;
  /** Zendesk's status word when it was collected (new, open, ..., deleted). */
  readonly zendeskStatus: string;
  /** Solved or closed without «incluir cerrados»: imported only to refresh a ticket an earlier pass imported (ADR-0078 §10). */
  readonly onlyIfImported: boolean;
  /** Left out at collection (deleted, unknown status, unmapped brand, not open): stored with that outcome, never imported. */
  readonly leftOut?: string;
}

/** One item of a run (`zendesk_import_items`). */
export interface ZendeskImportItem extends Omit<CollectedZendeskTicket, 'leftOut'> {
  readonly runId: string;
  readonly outcome: ZendeskImportItemOutcome;
  readonly number?: string;
  readonly comments?: number;
  readonly reason?: string;
  readonly field?: string;
  readonly error?: string;
  readonly sideConversations?: number;
  readonly attachmentsSkipped: readonly ZendeskImportSkippedAttachment[];
}

/**
 * The items of the runs of the organization of the context (ADR-0079 §4): one per run and Zendesk id. Every write joins the unit of work it is called in, so
 * the collection of a page and the run's counters commit together, and so do an item's outcome and the counters.
 */
export interface ZendeskImportItemRepository {
  /**
   * Stores the tickets of a page that the run does not have yet (`pending`, or `left_out` with their reason); a ticket it has already (a page read again
   * after a lost lease, or a ticket the export repeats) is left as it is. Answers the ones it stored.
   */
  addCollected(runId: string, tickets: readonly CollectedZendeskTicket[]): Promise<readonly CollectedZendeskTicket[]>;
  /** The next `limit` pending items of the run, oldest first by Zendesk creation time, then by Zendesk id (numerically). */
  nextPending(runId: string, limit: number): Promise<readonly ZendeskImportItem[]>;
  /** Stores the result of a pending item. False, and nothing written, when it is not pending (another run of the batch got there first). */
  recordResult(runId: string, zendeskId: string, result: ZendeskImportItemResult): Promise<boolean>;
  /** The item of the run with this Zendesk id. */
  find(runId: string, zendeskId: string): Promise<ZendeskImportItem | undefined>;
}

/** Where a listing of the items of a run goes on from: the last item it handed out. */
export interface ZendeskImportItemPosition {
  readonly createdAt: Date;
  readonly zendeskId: string;
}

/** The items of a run in the order of the import (Zendesk creation time, then Zendesk id numerically), a page at a time: the report of a run (ADR-0079 §5). */
export interface ZendeskImportItemReader {
  /** Up to `limit` items of the run after `after` (from the first when absent). */
  listAfter(runId: string, after: ZendeskImportItemPosition | undefined, limit: number): Promise<readonly ZendeskImportItem[]>;
}
