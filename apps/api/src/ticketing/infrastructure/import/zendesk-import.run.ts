import type { AppLogger } from '../../../shared/application/app-logger.js';
import { classifyError } from '../../../shared/infrastructure/safe-error-code.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { OpenTicketNotAllowedError } from '../../domain/ticketing.errors.js';
import type {
  ImportAttachmentSkipReason,
  ImportHistoricalTicketCommand,
  ImportHistoricalTicketError,
  ImportHistoricalTicketOutcome,
  ImportHistoricalTicketPreview,
} from '../../application/import-historical-ticket.js';
import type { ImportedTicketRecord } from '../../application/ports/ticket-import.source.js';
import { ImportSystem } from '../../domain/ticket-vocabulary.js';
import type { ZendeskReadOptions, ZendeskSkipReason, ZendeskSourceItem } from './zendesk/zendesk-ticket.source.js';
import type { ExportPosition, ZendeskFailure } from './zendesk/zendesk.client.js';

/** A lost race or a stale write is tried again this many times in all before the ticket is reported failed. */
const MAX_ATTEMPTS = 3;

/** What the run asks of the source: the tickets of the export in its order, a ticket it left out, and the cursor after each page (`ZendeskTicketSource`). */
export interface ZendeskImportSource {
  read(options: ZendeskReadOptions): AsyncIterable<Result<ZendeskSourceItem, ZendeskFailure>>;
}

/** The use case `ImportHistoricalTicket`, as the run calls it. */
export interface HistoricalTicketImporter {
  execute(command: ImportHistoricalTicketCommand): Promise<Result<ImportHistoricalTicketOutcome, ImportHistoricalTicketError>>;
  preview(command: ImportHistoricalTicketCommand): Promise<Result<ImportHistoricalTicketPreview, OpenTicketNotAllowedError>>;
  wasImported(ref: Pick<ImportedTicketRecord, 'system' | 'sourceId' | 'productId'>): Promise<boolean>;
}

export interface ZendeskImportOptions {
  readonly start: ExportPosition;
  readonly includeClosed: boolean;
  /** Checks every ticket through `preview` and writes nothing (ADR-0078 §1). */
  readonly dryRun: boolean;
  /** The `SYSTEM` actor with reason `import`, of the organization the tickets go to. */
  readonly actor: ActorRef;
  readonly correlationId: string;
}

/** One line of the report per Zendesk ticket: ids, codes and counts only. */
export interface ZendeskImportReportTicket {
  readonly zendeskId: string;
  readonly outcome: 'imported' | 'updated' | 'skipped' | 'rejected' | 'would_import' | 'would_update' | 'left_out' | 'failed' | 'not_attempted';
  /** The Tasuke number of the ticket, when there is one. */
  readonly number?: string;
  /** Comments written (or that would be): all on an import, the new ones on an update. */
  readonly comments?: number;
  readonly reason?: string;
  readonly field?: string;
  /** The code of a failure: a domain error's code, or a fault's class (never its message). */
  readonly error?: string;
  readonly sideConversations?: number;
}

/**
 * The operator's report of one run (ADR-0078 §1, §10). PERSONAL DATA: only the names of the files that were not imported (`attachmentsSkipped`), which the
 * operator needs to recover them by hand; never an address, a subject or a body. It never goes to a log.
 */
export interface ZendeskImportReport {
  readonly dryRun: boolean;
  /** The export was read to its end and every ticket of it was handled. */
  readonly complete: boolean;
  /** Why the export could not be read further, after the client's retries. */
  readonly sourceFailure?: ZendeskFailure;
  /** The cursor a new run resumes from: the last one every ticket before which was handled. Absent when the export handed none out. */
  readonly cursor?: string;
  readonly counts: {
    readonly read: number;
    readonly imported: number;
    readonly updated: number;
    readonly skipped: Readonly<Record<string, number>>;
    readonly rejected: Readonly<Record<string, number>>;
    readonly leftOut: Readonly<Record<string, number>>;
    readonly failed: number;
    readonly wouldImport: number;
    readonly wouldUpdate: number;
  };
  readonly tickets: readonly ZendeskImportReportTicket[];
  readonly attachmentsSkipped: ReadonlyArray<{ readonly zendeskId: string; readonly commentId: string; readonly fileName: string; readonly reason: ImportAttachmentSkipReason }>;
  readonly sideConversations: { readonly tickets: number; readonly total: number };
}

export interface ZendeskImportRunDeps {
  readonly source: ZendeskImportSource;
  readonly importer: HistoricalTicketImporter;
  readonly logger: AppLogger;
}

/** A ticket of the export with the position it was read at (what the cursors are counted against). */
interface ReadTicket {
  readonly record: ImportedTicketRecord;
  readonly readIndex: number;
}

const createdFirst = (a: ReadTicket, b: ReadTicket): number =>
  a.record.createdAt.getTime() - b.record.createdAt.getTime() || Number(a.record.sourceId) - Number(b.record.sourceId) || a.record.sourceId.localeCompare(b.record.sourceId);

/**
 * A refresh-only ticket (solved or closed in Zendesk) the use case found no earlier import of: left out as the source leaves one out (`not_open`), so the
 * report reads as if the source had known it.
 */
const NEVER_IMPORTED = (zendeskId: string): ZendeskImportReportTicket => ({ zendeskId, outcome: 'left_out', reason: 'not_open' satisfies ZendeskSkipReason });

const increment = (counts: Record<string, number>, key: string): void => {
  counts[key] = (counts[key] ?? 0) + 1;
};

/**
 * One run of `import zendesk` (ADR-0078 §1, §5, §10): reads the export from the start time or the saved cursor until its end (or the source's failure), then
 * imports the tickets it collected oldest first, so the new Tasuke numbers follow the order they were created in, and works out the cursor to save: the last
 * one before which every ticket was handled (imported, updated, skipped, rejected or left out). A lost race or a stale write is tried again; a fault that is
 * not a business outcome (the database went away) stops the imports there. A dry run calls `preview` instead and writes nothing. Logs ids and counts only.
 */
export class ZendeskImportRun {
  constructor(private readonly deps: ZendeskImportRunDeps) {}

  async run(options: ZendeskImportOptions): Promise<ZendeskImportReport> {
    const read: ReadTicket[] = [];
    const leftOut: ZendeskImportReportTicket[] = [];
    const cursors: Array<{ cursor: string; endOfStream: boolean; afterTickets: number }> = [];
    let sourceFailure: ZendeskFailure | undefined;
    // Without --include-closed a solved or closed ticket is read only when an earlier pass imported it, to refresh it (§10).
    const wasImported = (ticket: { readonly productId: string; readonly sourceId: string }) => this.deps.importer.wasImported({ system: ImportSystem.ZENDESK, ...ticket });
    for await (const item of this.deps.source.read({ start: options.start, includeClosed: options.includeClosed, wasImported })) {
      if (item.isErr()) {
        sourceFailure = item.unwrapErr();
        break;
      }
      const value = item.unwrap();
      if (value.kind === 'TICKET') read.push({ record: value.record, readIndex: read.length });
      else if (value.kind === 'SKIPPED') leftOut.push({ zendeskId: value.sourceId, outcome: 'left_out', reason: value.reason satisfies ZendeskSkipReason });
      else cursors.push({ cursor: value.cursor, endOfStream: value.endOfStream, afterTickets: read.length });
    }
    if (sourceFailure !== undefined) this.deps.logger.warn('zendesk_import_source_failed', { kind: sourceFailure.kind, endpoint: sourceFailure.endpoint, ...('status' in sourceFailure && sourceFailure.status !== undefined ? { status: sourceFailure.status } : {}) });

    const lines: ZendeskImportReportTicket[] = [];
    const attachmentsSkipped: Array<ZendeskImportReport['attachmentsSkipped'][number]> = [];
    let firstUnhandled = Number.POSITIVE_INFINITY;
    let stopped = false;
    for (const ticket of [...read].sort(createdFirst)) {
      const { record } = ticket;
      const side = record.sideConversationCount > 0 ? { sideConversations: record.sideConversationCount } : {};
      if (stopped) {
        lines.push({ zendeskId: record.sourceId, outcome: 'not_attempted', ...side });
        firstUnhandled = Math.min(firstUnhandled, ticket.readIndex);
        continue;
      }
      const command: ImportHistoricalTicketCommand = { actor: options.actor, record, correlationId: options.correlationId };
      try {
        const line = options.dryRun ? await this.preview(command) : await this.import(command, attachmentsSkipped);
        lines.push({ ...line, ...side });
        if (line.outcome === 'failed') firstUnhandled = Math.min(firstUnhandled, ticket.readIndex);
      } catch (error) {
        const { name, code } = classifyError(error);
        this.deps.logger.error('zendesk_import_ticket_fault', { zendeskId: record.sourceId, error: name, ...(code === undefined ? {} : { errorCode: code }) });
        lines.push({ zendeskId: record.sourceId, outcome: 'failed', error: name, ...side });
        firstUnhandled = Math.min(firstUnhandled, ticket.readIndex);
        stopped = true;
      }
    }

    const handled = cursors.filter((each) => each.afterTickets <= firstUnhandled);
    const last = handled.at(-1);
    const report = this.reportOf({
      dryRun: options.dryRun,
      // The source stops by itself only at the end of the export; a last page may hand out no cursor at all.
      complete: sourceFailure === undefined && firstUnhandled === Number.POSITIVE_INFINITY && (cursors.at(-1)?.endOfStream ?? true),
      sourceFailure,
      cursor: last?.cursor,
      read: read.length,
      tickets: [...lines, ...leftOut],
      attachmentsSkipped,
    });
    const { counts } = report;
    this.deps.logger.info('zendesk_import_finished', {
      dryRun: options.dryRun,
      complete: report.complete,
      read: counts.read,
      imported: counts.imported,
      updated: counts.updated,
      skipped: sum(counts.skipped),
      rejected: sum(counts.rejected),
      leftOut: sum(counts.leftOut),
      failed: counts.failed,
      wouldImport: counts.wouldImport,
      wouldUpdate: counts.wouldUpdate,
      attachmentsSkipped: attachmentsSkipped.length,
      cursorAdvanced: report.cursor !== undefined,
    });
    return report;
  }

  private async import(command: ImportHistoricalTicketCommand, attachmentsSkipped: Array<ZendeskImportReport['attachmentsSkipped'][number]>): Promise<ZendeskImportReportTicket> {
    const zendeskId = command.record.sourceId;
    let outcome = await this.deps.importer.execute(command);
    for (let attempt = 1; outcome.isErr() && attempt < MAX_ATTEMPTS; attempt += 1) outcome = await this.deps.importer.execute(command); // a lost race or a stale write may pass now
    if (outcome.isErr()) {
      const error = outcome.unwrapErr().code;
      this.deps.logger.warn('zendesk_import_ticket_failed', { zendeskId, error });
      return { zendeskId, outcome: 'failed', error };
    }
    const done = outcome.unwrap();
    switch (done.outcome) {
      case 'imported':
      case 'updated':
        for (const file of done.attachmentsSkipped) attachmentsSkipped.push({ zendeskId, commentId: file.commentSourceId, fileName: file.fileName, reason: file.reason });
        return { zendeskId, outcome: done.outcome, number: done.number, comments: done.comments };
      case 'skipped':
        return { zendeskId, outcome: 'skipped', number: done.number, reason: done.reason };
      case 'rejected':
        return { zendeskId, outcome: 'rejected', reason: done.reason, ...(done.field === undefined ? {} : { field: done.field }) };
      case 'left_out':
        return NEVER_IMPORTED(zendeskId);
    }
  }

  private async preview(command: ImportHistoricalTicketCommand): Promise<ZendeskImportReportTicket> {
    const zendeskId = command.record.sourceId;
    const previewed = await this.deps.importer.preview(command);
    if (previewed.isErr()) return { zendeskId, outcome: 'failed', error: previewed.unwrapErr().code };
    const seen = previewed.unwrap();
    switch (seen.outcome) {
      case 'would_import':
        return { zendeskId, outcome: 'would_import', comments: seen.comments };
      case 'would_update':
        return { zendeskId, outcome: 'would_update', number: seen.number, comments: seen.comments };
      case 'skipped':
        return { zendeskId, outcome: 'skipped', number: seen.number, reason: seen.reason };
      case 'rejected':
        return { zendeskId, outcome: 'rejected', reason: seen.reason, ...(seen.field === undefined ? {} : { field: seen.field }) };
      case 'left_out':
        return NEVER_IMPORTED(zendeskId);
    }
  }

  private reportOf(input: {
    dryRun: boolean;
    complete: boolean;
    sourceFailure: ZendeskFailure | undefined;
    cursor: string | undefined;
    read: number;
    tickets: ZendeskImportReportTicket[];
    attachmentsSkipped: ZendeskImportReport['attachmentsSkipped'];
  }): ZendeskImportReport {
    const skipped: Record<string, number> = {};
    const rejected: Record<string, number> = {};
    const leftOut: Record<string, number> = {};
    const tally = { imported: 0, updated: 0, failed: 0, wouldImport: 0, wouldUpdate: 0 };
    let sideTickets = 0;
    let sideTotal = 0;
    for (const ticket of input.tickets) {
      if (ticket.sideConversations !== undefined) {
        sideTickets += 1;
        sideTotal += ticket.sideConversations;
      }
      switch (ticket.outcome) {
        case 'imported':
          tally.imported += 1;
          break;
        case 'updated':
          tally.updated += 1;
          break;
        case 'would_import':
          tally.wouldImport += 1;
          break;
        case 'would_update':
          tally.wouldUpdate += 1;
          break;
        case 'skipped':
          increment(skipped, ticket.reason ?? 'unknown');
          break;
        case 'rejected':
          increment(rejected, ticket.reason ?? 'unknown');
          break;
        case 'left_out':
          increment(leftOut, ticket.reason ?? 'unknown');
          break;
        case 'failed':
        case 'not_attempted':
          tally.failed += 1;
          break;
      }
    }
    return {
      dryRun: input.dryRun,
      complete: input.complete,
      ...(input.sourceFailure === undefined ? {} : { sourceFailure: input.sourceFailure }),
      ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
      counts: { read: input.read, imported: tally.imported, updated: tally.updated, skipped, rejected, leftOut, failed: tally.failed, wouldImport: tally.wouldImport, wouldUpdate: tally.wouldUpdate },
      tickets: input.tickets,
      attachmentsSkipped: input.attachmentsSkipped,
      sideConversations: { tickets: sideTickets, total: sideTotal },
    };
  }
}

function sum(counts: Readonly<Record<string, number>>): number {
  return Object.values(counts).reduce((total, count) => total + count, 0);
}
