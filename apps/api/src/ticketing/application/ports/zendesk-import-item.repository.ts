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

/** The longest Zendesk id an item keeps: Zendesk's ids are unsigned 64-bit numbers, at most 20 digits. */
export const ZENDESK_ID_MAX_DIGITS = 20;
const ZENDESK_ID = /^[1-9]\d{0,19}$/;

/** A Zendesk id as items hold it: a positive whole number written in decimal digits with no leading zero, so that one id has exactly one spelling. */
export const isZendeskId = (value: string): boolean => ZENDESK_ID.test(value);

/**
 * The order of two Zendesk ids as numbers, without converting them (a JavaScript number loses ids beyond 2^53): a shorter id is smaller, and ids of the
 * same length compare digit by digit.
 */
export const compareZendeskIds = (a: string, b: string): number => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);

/**
 * The refusal of a page holding an id that is not one (a broken source: the export's ids are numbers), checked before anything of it is stored: a fault
 * the adapter throws, never a partial page. `undefined` when every id is one.
 */
export function zendeskIdsRefusal(tickets: readonly { readonly zendeskId: string }[]): RangeError | undefined {
  return tickets.every((ticket) => isZendeskId(ticket.zendeskId)) ? undefined : new RangeError('A Zendesk id is a positive whole number in decimal digits');
}

/** One ticket of the export, as the collection phase stores it: only what ordering and the report need (ADR-0079 §4), never its content. */
export interface CollectedZendeskTicket {
  /** The Zendesk id: decimal digits with no leading zero (`isZendeskId`). */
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
   * after a lost lease, or a ticket the export repeats) is left as it is. Answers the ones it stored. A page holding an id that is not one
   * (`isZendeskId`) throws a `RangeError` and stores none of it.
   */
  addCollected(runId: string, tickets: readonly CollectedZendeskTicket[]): Promise<readonly CollectedZendeskTicket[]>;
  /** The next `limit` pending items of the run, oldest first by Zendesk creation time, then by Zendesk id (numerically, `compareZendeskIds`). */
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

/** The items of a listing that matter: one outcome, and within it one reason code. */
export interface ZendeskImportItemFilter {
  readonly outcome?: ZendeskImportItemOutcome;
  readonly reason?: string;
}

/** The items of a run in the order of the import (Zendesk creation time, then Zendesk id numerically), a page at a time: the report of a run (ADR-0079 §5). */
export interface ZendeskImportItemReader {
  /** Up to `limit` items of the run after `after` (from the first when absent), only the ones `filter` names when given. */
  listAfter(runId: string, after: ZendeskImportItemPosition | undefined, limit: number, filter?: ZendeskImportItemFilter): Promise<readonly ZendeskImportItem[]>;
}

/** The deletion of the items of old runs (ADR-0079 §7): the runs and their counters stay. */
export interface ZendeskImportItemCleanup {
  /** Deletes up to `limit` items of these runs; answers how many it deleted. */
  deleteOfRuns(runIds: readonly string[], limit: number): Promise<number>;
  /** Whether the organization has any item left, of any run. */
  any(): Promise<boolean>;
}
