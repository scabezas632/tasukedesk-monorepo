import type { AppLogger } from '../../../shared/application/app-logger.js';
import { classifyError } from '../../../shared/infrastructure/safe-error-code.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { ImportAttachmentSkipReason, SkippedImportAttachment } from '../../application/import-files.js';
import { IMPORT_REASON } from '../../application/import-historical-ticket.js';
import type { ImportAttachmentSource } from '../../application/ports/import-attachment.source.js';
import type { ImportedTicketReader, ImportedTicketRow } from '../../application/ports/imported-ticket.reader.js';
import type { ResyncImportedTicket } from '../../application/resync-imported-ticket.js';
import { ImportSystem } from '../../domain/ticket-vocabulary.js';
import { ZendeskAttachmentSource } from './zendesk/zendesk-attachment.source.js';
import { ZendeskClient } from './zendesk/zendesk.client.js';
import type { ZendeskConnection, ZendeskFailure } from './zendesk/zendesk.client.js';
import type { ZendeskMapping } from './zendesk/zendesk-mapping.js';
import { ZendeskTicketSource } from './zendesk/zendesk-ticket.source.js';

/** What the command asks of the re-sync use case (ADR-0106). */
export type ZendeskResyncer = Pick<ResyncImportedTicket, 'execute' | 'preview' | 'pending'>;

/** Tickets read from the store per page: small, since each one is read from Zendesk before the next page. */
const PAGE_SIZE = 100;

/** Zendesk refused the credentials or could not answer after the client's retries: every ticket after would fail the same way, so the pass stops. */
const ACCOUNT_FAILURES: ReadonlySet<ZendeskFailure['kind']> = new Set(['UNAUTHORIZED', 'FORBIDDEN', 'UNAVAILABLE']);

/** Why a pass stops when the imported tickets cannot be read from the store: a code only, never the driver's message (it can echo a value). */
const STORE_UNAVAILABLE = 'STORE_UNAVAILABLE';

/** One line of the report per ticket taken: ids, codes and counts only. */
export interface ZendeskResyncLine {
  readonly zendeskId: string;
  readonly number: string;
  readonly outcome: 'resynced' | 'unchanged' | 'skipped' | 'would_resync' | 'failed';
  /** Why a ticket was left alone (`answered_in_tasuke`, `not_modifiable`, `not_imported`, `not_found`, or the source's own reason). */
  readonly reason?: string;
  /** The code of a failure: a domain error's or Zendesk's (never a message). */
  readonly error?: string;
  /** Messages rewritten (or that would be). */
  readonly messages: number;
  /** Inline images added (or that would be tried). */
  readonly images: number;
  /** ADR-0106 §5: the Zendesk ids of the comments it no longer has: their messages stay as they are, and a later run tries them again. */
  readonly commentsNotFound?: readonly string[];
}

/**
 * The operator's report of `import zendesk --resync` (ADR-0106 §1). PERSONAL DATA: only the names of the files that were not stored (`attachmentsSkipped`; in a
 * dry run, the ones the real pass would skip), never an address, a subject or a body. It never goes to a log.
 */
export interface ZendeskResyncReport {
  readonly mode: 'resync';
  readonly dryRun: boolean;
  /** Every imported ticket was taken and none failed: not interrupted, and Zendesk did not stop the pass. */
  readonly complete: boolean;
  /**
   * Why the pass stopped before the last ticket: `INTERRUPTED`, `STORE_UNAVAILABLE` (a page of the imported tickets could not be read), or Zendesk's code
   * (`ZENDESK_UNAUTHORIZED`, ...). Absent when it reached the end.
   */
  readonly stopped?: string;
  readonly counts: {
    readonly read: number;
    readonly resynced: number;
    readonly unchanged: number;
    readonly skipped: number;
    readonly wouldResync: number;
    readonly failed: number;
    readonly messages: number;
    readonly images: number;
  };
  readonly tickets: readonly ZendeskResyncLine[];
  readonly attachmentsSkipped: ReadonlyArray<{ readonly zendeskId: string; readonly commentId: string; readonly fileName: string; readonly reason: ImportAttachmentSkipReason }>;
}

export interface ZendeskResyncInput {
  readonly tenantId: TenantId;
  readonly dryRun: boolean;
  readonly connection: ZendeskConnection;
  readonly mapping: ZendeskMapping;
  readonly clock: Clock;
  readonly resyncerFor: (attachments: ImportAttachmentSource) => ZendeskResyncer;
  readonly tickets: ImportedTicketReader;
  readonly log: AppLogger;
  /** Whether SIGINT or SIGTERM arrived: the pass stops before the next ticket. */
  readonly interrupted: () => boolean;
  readonly correlationId: string;
  readonly fetchImpl?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
}

const zendeskCodeOf = (failure: ZendeskFailure): string => `ZENDESK_${failure.kind}`;

/** A fault as its class and code only: a driver message can echo a value. */
function faultCodeOf(error: unknown): string {
  const { name, code } = classifyError(error);
  return code === undefined ? name : `${name} ${code}`;
}

/**
 * ADR-0106 §1: re-syncs the organization's imported Zendesk tickets one at a time, with ONE client for the whole pass (the account's requests per minute; a
 * 429 is waited out as Zendesk asks) and no stored run of the import engine, so it never counts as an import nor moves a cursor. For each ticket a re-sync
 * may take (`ImportedTicketReader`), the use case first says whether it has anything to take: only then is Zendesk asked for it (`ticketById`, closed ones
 * included) and the use case runs (or previews it, in a dry run). A ticket Zendesk no longer has is `not_found`. It stops between tickets when interrupted,
 * and at once when Zendesk refuses the credentials or cannot answer, or when the store cannot read the next page; the report still holds every ticket taken.
 * Logs ids, codes and counts only (golden rule 7).
 */
export async function resyncZendeskTickets(input: ZendeskResyncInput): Promise<ZendeskResyncReport> {
  const client = new ZendeskClient(input.connection, { clock: input.clock, ...(input.sleep === undefined ? {} : { sleep: input.sleep }), ...(input.fetchImpl === undefined ? {} : { fetchImpl: input.fetchImpl }) });
  const attachments = new ZendeskAttachmentSource(client);
  const source = new ZendeskTicketSource({ client, mapping: input.mapping, attachments });
  const resyncer = input.resyncerFor(attachments);
  const actor = { type: 'SYSTEM', tenantId: input.tenantId, reason: IMPORT_REASON } as const;

  const tickets: ZendeskResyncLine[] = [];
  const attachmentsSkipped: Array<ZendeskResyncReport['attachmentsSkipped'][number]> = [];
  let stopped: string | undefined;

  /** One ticket: the line of the report, or why the whole pass stops. */
  const take = async (row: ImportedTicketRow): Promise<ZendeskResyncLine | { readonly stop: string }> => {
    const line = (outcome: ZendeskResyncLine['outcome'], facts: Partial<ZendeskResyncLine> = {}): ZendeskResyncLine => ({ zendeskId: row.sourceId, number: row.number, outcome, messages: 0, images: 0, ...facts });
    const reportSkipped = (files: readonly SkippedImportAttachment[]): void => {
      for (const file of files) attachmentsSkipped.push({ zendeskId: row.sourceId, commentId: file.commentSourceId, fileName: file.fileName, reason: file.reason });
    };
    const pending = await resyncer.pending({ actor, ticketId: row.id });
    if (pending.isErr()) return line('failed', { error: pending.unwrapErr().code });
    if (pending.unwrap() === 'up_to_date') return line('unchanged');
    if (pending.unwrap() !== 'pending') return line('skipped', { reason: pending.unwrap() });

    const read = await source.ticketById(row.sourceId, { includeClosed: true });
    if (read.isErr()) {
      const failure = read.unwrapErr();
      return ACCOUNT_FAILURES.has(failure.kind) ? { stop: zendeskCodeOf(failure) } : line('failed', { error: zendeskCodeOf(failure) });
    }
    const item = read.unwrap();
    if (item.kind === 'SKIPPED') return line('skipped', { reason: item.reason === 'gone' || item.reason === 'deleted' ? 'not_found' : item.reason });

    const command = { actor, record: item.record, correlationId: input.correlationId };
    if (input.dryRun) {
      const previewed = await resyncer.preview(command);
      if (previewed.isErr()) return line('failed', { error: previewed.unwrapErr().code });
      const preview = previewed.unwrap();
      if (preview.outcome === 'skipped') return line('skipped', { reason: preview.reason });
      reportSkipped(preview.attachmentsSkipped); // the inline images over the limits of a message, as the real pass would skip them
      return line(preview.outcome, { messages: preview.messages, images: preview.images, ...notFound(preview.commentsNotFound) });
    }
    const resynced = await resyncer.execute(command);
    if (resynced.isErr()) return line('failed', { error: resynced.unwrapErr().code });
    const outcome = resynced.unwrap();
    if (outcome.outcome === 'skipped') return line('skipped', { reason: outcome.reason });
    reportSkipped(outcome.attachmentsSkipped);
    return line(outcome.outcome, { messages: outcome.messages, images: outcome.images, ...notFound(outcome.commentsNotFound) });
  };

  input.log.info('zendesk_resync_started', { organization: input.tenantId, dryRun: input.dryRun });
  let afterId: string | undefined;
  paging: for (;;) {
    if (input.interrupted()) {
      stopped = 'INTERRUPTED';
      break;
    }
    let page: readonly ImportedTicketRow[];
    try {
      page = await input.tickets.modifiablePage({ system: ImportSystem.ZENDESK, limit: PAGE_SIZE, ...(afterId === undefined ? {} : { afterId }) });
    } catch (error) {
      stopped = STORE_UNAVAILABLE; // the next page would fail the same way: the report still says what the pages read so far did
      input.log.error('zendesk_resync_stopped', { error: STORE_UNAVAILABLE, fault: faultCodeOf(error) });
      break;
    }
    for (const row of page) {
      if (input.interrupted()) {
        stopped = 'INTERRUPTED';
        break paging;
      }
      let taken: Awaited<ReturnType<typeof take>>;
      try {
        taken = await take(row);
      } catch (error) {
        taken = { zendeskId: row.sourceId, number: row.number, outcome: 'failed', error: faultCodeOf(error), messages: 0, images: 0 };
      }
      if ('stop' in taken) {
        stopped = taken.stop;
        input.log.error('zendesk_resync_stopped', { zendeskId: row.sourceId, error: taken.stop });
        break paging;
      }
      tickets.push(taken);
      input.log.info('zendesk_resync_ticket', { zendeskId: taken.zendeskId, number: taken.number, outcome: taken.outcome, ...(taken.reason === undefined ? {} : { reason: taken.reason }), ...(taken.error === undefined ? {} : { error: taken.error }), messages: taken.messages, images: taken.images });
    }
    const last = page.at(-1);
    if (last === undefined || page.length < PAGE_SIZE) break;
    afterId = last.id;
  }

  const count = (outcome: ZendeskResyncLine['outcome']): number => tickets.filter((each) => each.outcome === outcome).length;
  const counts = {
    read: tickets.length,
    resynced: count('resynced'),
    unchanged: count('unchanged'),
    skipped: count('skipped'),
    wouldResync: count('would_resync'),
    failed: count('failed'),
    messages: tickets.reduce((sum, each) => sum + each.messages, 0),
    images: tickets.reduce((sum, each) => sum + each.images, 0),
  };
  return { mode: 'resync', dryRun: input.dryRun, complete: stopped === undefined && counts.failed === 0, ...(stopped === undefined ? {} : { stopped }), counts, tickets, attachmentsSkipped };
}

const notFound = (commentsNotFound: readonly string[]): { commentsNotFound?: readonly string[] } => (commentsNotFound.length === 0 ? {} : { commentsNotFound: [...commentsNotFound] });
