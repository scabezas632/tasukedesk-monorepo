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
  /** The run's created-since cutoff (ISO 8601), when it has one: tickets created before it are left out as `created_before_start`. */
  readonly createdSince?: string;
  readonly counts: {
    /** Every ticket the export handed out, left out ones included (also the ones counted with no line: see `tickets`). */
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
  /**
   * Every ticket of the export, in the order of the import (Zendesk creation time), left out ones in their place, except the ones of an unmapped brand or
   * created before the cutoff (`unmapped_brand`, `created_before_start`): those are only counted, in `counts.leftOut` and `counts.read`.
   */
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
    ...(run.createdSince === null ? {} : { createdSince: run.createdSince.toISOString() }),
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

/** A run and its items a page at a time (`OpenZendeskImportReport`): what the streamed reports read. */
export interface ZendeskImportReportPages {
  readonly run: ZendeskImportRunSnapshot;
  pages(pageSize: number): AsyncIterable<readonly ZendeskImportItem[]>;
}

/**
 * The report of a run as JSON text, streamed (ADR-0079 §5): the same content as the command's `--report` (`buildZendeskImportReport`), with the keys that
 * need every item (`counts`, `sideConversations`) after the tickets, so only the files that were not imported are held while it is written.
 */
export async function* streamZendeskImportReportJson(source: ZendeskImportReportPages, pageSize = REPORT_PAGE): AsyncGenerator<string> {
  const { run } = source;
  const complete = isCompleteRun(run);
  const head = {
    runId: run.id,
    state: run.state,
    dryRun: run.dryRun,
    complete,
    ...(run.failureReason === null ? {} : { failureReason: run.failureReason }),
    ...(complete && run.cursor !== null ? { cursor: run.cursor } : {}),
    ...(run.createdSince === null ? {} : { createdSince: run.createdSince.toISOString() }),
  };
  yield `${JSON.stringify(head).slice(0, -1)},"tickets":[`;
  const attachmentsSkipped: Array<ZendeskImportReport['attachmentsSkipped'][number]> = [];
  let notAttempted = 0;
  let sideTotal = 0;
  let first = true;
  for await (const page of source.pages(pageSize)) {
    let chunk = '';
    for (const item of page) {
      const line = lineOf(item);
      if (line.outcome === 'not_attempted') notAttempted += 1;
      sideTotal += item.sideConversations ?? 0;
      for (const file of item.attachmentsSkipped) attachmentsSkipped.push({ zendeskId: item.zendeskId, commentId: file.commentId, fileName: file.fileName, reason: file.reason });
      chunk += `${first ? '' : ','}${JSON.stringify(line)}`;
      first = false;
    }
    yield chunk;
  }
  const c = run.counters;
  const counts: ZendeskImportReport['counts'] = {
    read: c.collected,
    imported: c.imported,
    updated: c.updated,
    skipped: c.skipped,
    rejected: c.rejected,
    leftOut: c.leftOut,
    failed: c.failed + notAttempted,
    wouldImport: c.wouldImport,
    wouldUpdate: c.wouldUpdate,
  };
  yield `],"attachmentsSkipped":${JSON.stringify(attachmentsSkipped)},"sideConversations":${JSON.stringify({ tickets: c.sideConversations, total: sideTotal })},"counts":${JSON.stringify(counts)}}`;
}

/** The columns of the CSV report: a ticket per row; each file that was not imported is a row of its own (`attachment_skipped`) right after its ticket. */
export const ZENDESK_IMPORT_REPORT_CSV_COLUMNS = ['zendeskId', 'number', 'outcome', 'reason', 'field', 'comments', 'commentId', 'fileName'] as const;

/**
 * A CSV cell (RFC 4180): quoted when it holds a comma, a quote or a line break, its quotes doubled. A value a spreadsheet would run as a formula (it starts with
 * `=`, `+`, `-`, `@`, a tab or a carriage return: a file name is someone's text) is prefixed with `'` so it stays text.
 */
function cell(value: string | number | undefined): string {
  if (value === undefined) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
const row = (cells: ReadonlyArray<string | number | undefined>): string => `${cells.map(cell).join(',')}\r\n`;

/**
 * The report of a run as CSV, streamed (ADR-0079 §5): one row per Zendesk ticket in the order of the import (`zendeskId, number, outcome, reason, field,
 * comments`), and after it one row per file of that ticket that was not imported, with the outcome `attachment_skipped`, the skip reason, the comment and the
 * file name. Ids, codes, counts and file names only (golden rule 7).
 */
export async function* streamZendeskImportReportCsv(source: ZendeskImportReportPages, pageSize = REPORT_PAGE): AsyncGenerator<string> {
  yield row(ZENDESK_IMPORT_REPORT_CSV_COLUMNS);
  for await (const page of source.pages(pageSize)) {
    let chunk = '';
    for (const item of page) {
      const line = lineOf(item);
      chunk += row([line.zendeskId, line.number, line.outcome, line.reason, line.field, line.comments, undefined, undefined]);
      for (const file of item.attachmentsSkipped) chunk += row([item.zendeskId, undefined, 'attachment_skipped', file.reason, undefined, undefined, file.commentId, file.fileName]);
    }
    yield chunk;
  }
}
