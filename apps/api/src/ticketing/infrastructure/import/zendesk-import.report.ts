import type { ImportAttachmentSkipReason } from '../../application/import-historical-ticket.js';
import type { ZendeskImportItem, ZendeskImportItemReader } from '../../application/ports/zendesk-import-item.repository.js';
import { ZendeskImportRunState } from '../../domain/zendesk-import-run.js';
import type { ZendeskImportRunFailureReason, ZendeskImportRunSnapshot } from '../../domain/zendesk-import-run.js';

/** Items read per query while the report is built. */
const REPORT_PAGE = 500;

/** One line of the report per Zendesk ticket: ids, codes and counts only. `not_attempted`: the run ended (failed, cancelled) before it reached the ticket. */
export interface ZendeskImportReportTicket {
  readonly zendeskId: string;
  readonly outcome: 'imported' | 'updated' | 'skipped' | 'rejected' | 'would_import' | 'would_update' | 'left_out' | 'failed' | 'not_attempted';
  /** The Tasuke number of the ticket, when there is one. */
  readonly number?: string;
  /** Comments written (or that would be): all on an import, the new ones on an update. */
  readonly comments?: number;
  readonly reason?: string;
  readonly field?: string;
  /** The code of a failure: a domain error's code (never its message). */
  readonly error?: string;
  readonly sideConversations?: number;
}

/**
 * The operator's report of one run of `import zendesk` (ADR-0078 §1, §10), built from the stored run and its items (ADR-0079 §4, §5). PERSONAL DATA: only
 * the names of the files that were not imported (`attachmentsSkipped`), which the operator needs to recover them by hand; never an address, a subject or a
 * body. It never goes to a log.
 */
export interface ZendeskImportReport {
  /** The stored run: the panel shows it too. */
  readonly runId: string;
  readonly state: ZendeskImportRunState;
  readonly dryRun: boolean;
  /** The run completed (the export was read to its end) and no ticket of it failed. */
  readonly complete: boolean;
  /** Why the run failed: a code of the run, never a provider message. */
  readonly failureReason?: ZendeskImportRunFailureReason;
  /** The cursor a new run resumes from; only when the run is complete (every ticket before it was handled). */
  readonly cursor?: string;
  readonly counts: {
    /** Every ticket the export handed out, left out ones included. */
    readonly read: number;
    readonly imported: number;
    readonly updated: number;
    readonly skipped: Readonly<Record<string, number>>;
    readonly rejected: Readonly<Record<string, number>>;
    readonly leftOut: Readonly<Record<string, number>>;
    /** Failed tickets and the ones not attempted. */
    readonly failed: number;
    readonly wouldImport: number;
    readonly wouldUpdate: number;
  };
  /** Every ticket of the export, in the order of the import (Zendesk creation time), left out ones in their place. */
  readonly tickets: readonly ZendeskImportReportTicket[];
  readonly attachmentsSkipped: ReadonlyArray<{ readonly zendeskId: string; readonly commentId: string; readonly fileName: string; readonly reason: ImportAttachmentSkipReason }>;
  readonly sideConversations: { readonly tickets: number; readonly total: number };
}

const OPTIONAL_FACTS = ['number', 'comments', 'reason', 'field', 'error', 'sideConversations'] as const;

function lineOf(item: ZendeskImportItem): ZendeskImportReportTicket {
  if (item.outcome === 'pending') return { zendeskId: item.zendeskId, outcome: 'not_attempted' };
  const line: Record<string, unknown> = { zendeskId: item.zendeskId, outcome: item.outcome };
  for (const key of OPTIONAL_FACTS) if (item[key] !== undefined) line[key] = item[key];
  return line as unknown as ZendeskImportReportTicket;
}

/** Whether the run is complete: it read the export to its end and handled every ticket, none failed. Only then is its cursor one to resume from. */
export const isCompleteRun = (run: ZendeskImportRunSnapshot): boolean => run.state === ZendeskImportRunState.COMPLETED && run.counters.failed === 0;

/** The report of a finished run: its counters, and one line per item read a page at a time. */
export async function buildZendeskImportReport(run: ZendeskImportRunSnapshot, items: ZendeskImportItemReader, pageSize = REPORT_PAGE): Promise<ZendeskImportReport> {
  const tickets: ZendeskImportReportTicket[] = [];
  const attachmentsSkipped: Array<ZendeskImportReport['attachmentsSkipped'][number]> = [];
  let notAttempted = 0;
  let sideTotal = 0;
  for (let page = await items.listAfter(run.id, undefined, pageSize); page.length > 0; ) {
    for (const item of page) {
      const line = lineOf(item);
      tickets.push(line);
      if (line.outcome === 'not_attempted') notAttempted += 1;
      sideTotal += item.sideConversations ?? 0;
      for (const file of item.attachmentsSkipped) attachmentsSkipped.push({ zendeskId: item.zendeskId, commentId: file.commentId, fileName: file.fileName, reason: file.reason });
    }
    const last = page.at(-1) as ZendeskImportItem;
    page = page.length < pageSize ? [] : await items.listAfter(run.id, { createdAt: last.createdAt, zendeskId: last.zendeskId }, pageSize);
  }
  const c = run.counters;
  const complete = isCompleteRun(run);
  return {
    runId: run.id,
    state: run.state,
    dryRun: run.dryRun,
    complete,
    ...(run.failureReason === null ? {} : { failureReason: run.failureReason }),
    ...(complete && run.cursor !== null ? { cursor: run.cursor } : {}),
    counts: {
      read: c.collected,
      imported: c.imported,
      updated: c.updated,
      skipped: c.skipped,
      rejected: c.rejected,
      leftOut: c.leftOut,
      failed: c.failed + notAttempted,
      wouldImport: c.wouldImport,
      wouldUpdate: c.wouldUpdate,
    },
    tickets,
    attachmentsSkipped,
    sideConversations: { tickets: c.sideConversations, total: sideTotal },
  };
}
