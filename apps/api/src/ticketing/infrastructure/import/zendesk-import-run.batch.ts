import type { AppLogger } from '../../../shared/application/app-logger.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { UnitOfWork } from '../../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { DomainContext, DomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { IMPORT_REASON } from '../../application/import-historical-ticket.js';
import type {
  ImportHistoricalTicketCommand,
  ImportLeftOut,
  ImportHistoricalTicketError,
  ImportHistoricalTicketOutcome,
  ImportHistoricalTicketPreview,
} from '../../application/import-historical-ticket.js';
import type { ImportedTicketRecord } from '../../application/ports/ticket-import.source.js';
import type { OpenTicketNotAllowedError } from '../../domain/ticketing.errors.js';
import type { ImportAttachmentSource } from '../../application/ports/import-attachment.source.js';
import type { ZendeskImportItem, ZendeskImportItemRepository, ZendeskImportItemResult } from '../../application/ports/zendesk-import-item.repository.js';
import { ImportSystem } from '../../domain/ticket-vocabulary.js';
import { ZendeskImportRun } from '../../domain/zendesk-import-run.js';
import type { ZendeskImportRunFailureReason } from '../../domain/zendesk-import-run.js';
import type { ZendeskImportRunRepository } from '../../domain/zendesk-import-run.repository.js';
import { ZendeskAttachmentSource } from './zendesk/zendesk-attachment.source.js';
import { COUNT_ONLY_SKIP_REASONS, ZendeskTicketSource } from './zendesk/zendesk-ticket.source.js';
import type { ZendeskSkipReason } from './zendesk/zendesk-ticket.source.js';
import { ZendeskClient } from './zendesk/zendesk.client.js';
import type { ZendeskFailure } from './zendesk/zendesk.client.js';
import type { ZendeskRunConnections } from './zendesk-run-connections.js';

/** Items imported per batch: each is a few calls to Zendesk and one import, so a batch stays well within the scheduler's lease. */
export const ZENDESK_IMPORT_BATCH = 25;
/** Tickets per export page in the collection phase (Zendesk allows up to 1000). */
export const ZENDESK_COLLECT_PAGE = 100;
/** How long a run waits when Zendesk is unavailable and said nothing of when to come back. */
const UNAVAILABLE_PAUSE_MS = 60_000;
/** A run that kept pausing for Zendesk this long in a row fails (`RETRIES_EXHAUSTED`) instead of waiting for ever. */
export const ZENDESK_PAUSE_LIMIT_MS = 2 * 3_600_000;
/** A lost race or a stale write is tried again this many times in all before the ticket is reported failed (as the command does). */
const MAX_ATTEMPTS = 3;

const FAILURE_REASON_OF: Readonly<Record<Exclude<ZendeskFailure['kind'], 'UNAVAILABLE'>, ZendeskImportRunFailureReason>> = {
  UNAUTHORIZED: 'ZENDESK_UNAUTHORIZED',
  FORBIDDEN: 'ZENDESK_FORBIDDEN',
  NOT_FOUND: 'ZENDESK_NOT_FOUND',
  REJECTED: 'ZENDESK_REJECTED',
  MALFORMED: 'ZENDESK_MALFORMED',
  TOO_LARGE: 'ZENDESK_TOO_LARGE',
};

/** The use case `ImportHistoricalTicket`, as a batch calls it. */
export interface HistoricalTicketImporter {
  execute(command: ImportHistoricalTicketCommand): Promise<Result<ImportHistoricalTicketOutcome, ImportHistoricalTicketError>>;
  preview(command: ImportHistoricalTicketCommand): Promise<Result<ImportHistoricalTicketPreview, OpenTicketNotAllowedError>>;
  wasImported(ref: Pick<ImportedTicketRecord, 'system' | 'sourceId' | 'productId'>): Promise<boolean>;
}

export interface ZendeskImportRunBatchDeps {
  readonly runs: ZendeskImportRunRepository;
  readonly items: ZendeskImportItemRepository;
  readonly connections: ZendeskRunConnections;
  /** `ImportHistoricalTicket` with the source of this batch's files (the source holds the run's credentials and the files it saw). */
  importerFor(attachments: ImportAttachmentSource): HistoricalTicketImporter;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  /** The client's budget of requests per minute runs on it (a live clock: the budget waits for time to pass). */
  readonly clock: Clock;
  readonly logger: AppLogger;
  readonly fetchImpl?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly batchSize?: number;
  readonly pageSize?: number;
}

export interface AdvanceZendeskImportRun {
  readonly runId: string;
  readonly tenantId: TenantId;
  /** When the runs of the task began pausing in a row (`ScheduledTaskRun.deferredSince`): bounds the wait for Zendesk. */
  readonly deferredSince?: Date;
}

/**
 * How a write of the run went: saved (the run as written), stale (another batch moved the run: running the batch again reads it as it is now) or refused
 * for a reason a new batch does not change (a transition the run refuses, a store's refusal other than a stale write), with that refusal's code.
 */
type Persisted = { readonly kind: 'SAVED'; readonly run: ZendeskImportRun } | { readonly kind: 'STALE' } | { readonly kind: 'REFUSED'; readonly code: string };

/** What a batch does with one Zendesk ticket, once loaded. */
type Loaded = { readonly kind: 'RESULT'; readonly result: ZendeskImportItemResult } | { readonly kind: 'FAILURE'; readonly failure: ZendeskFailure };

const tallyLeftOut = (tickets: readonly { readonly leftOut?: string }[]): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const { leftOut } of tickets) if (leftOut !== undefined) counts[leftOut] = (counts[leftOut] ?? 0) + 1;
  return counts;
};

/**
 * One batch of a run of the Zendesk import (ADR-0079 §4), as the scheduler task `ticketing.zendesk-import-run` runs it, at least once:
 *
 * - A run whose cancel was requested is closed as CANCELLED before anything else; a QUEUED one begins.
 * - Collecting: ONE page of the export from the saved cursor; its heads become items (a ticket the run has already is left as it is) and the cursor and
 *   counters are saved with them in one unit of work, so a page read again after a lost lease counts nothing twice. The end of the export starts the import.
 *   A ticket of an unmapped brand or created before the run's cutoff (`COUNT_ONLY_SKIP_REASONS`) is counted with no item: no list or report row. With no
 *   item to tell it was seen, such a ticket that the export hands out twice (updated again while the run collects) counts twice.
 * - Importing: the next pending items by Zendesk creation time; each is asked again by id and handed to `ImportHistoricalTicket` (`preview` in a dry run),
 *   and its outcome is stored with the counters in one unit of work. None left: COMPLETED. The import is idempotent (ADR-0078 §2), so an item imported by a
 *   run that died before storing its outcome is found already imported.
 * - Zendesk asked to slow down (429) or unavailable: DEFERRED until Retry-After (a minute without it), spending no attempt; after `ZENDESK_PAUSE_LIMIT_MS`
 *   of pauses in a row, FAILED. Any other refusal of Zendesk (a malformed answer, a revoked token) fails the run with a reason code.
 * - Otherwise RESCHEDULED at once for the next batch, and so is a stale write of the run (another batch moved it). A write refused for any other reason
 *   fails the run (`WRITE_REFUSED`) instead of rescheduling it at once for ever. A fault (the database) is thrown: the task retries it, and `giveUp` fails the
 *   run after the last attempt.
 *
 * Logs carry the run id, Zendesk ids, codes and counts only (golden rule 7): never a subject, an address, the cursor or the token.
 */
export class ZendeskImportRunBatch {
  private readonly batchSize: number;
  /** One client per run in this process, so its budget of requests per minute (and the export's) spans the batches of the run, not one batch. */
  private readonly clients = new Map<string, ZendeskClient>();

  constructor(private readonly deps: ZendeskImportRunBatchDeps) {
    this.batchSize = deps.batchSize ?? ZENDESK_IMPORT_BATCH;
  }

  async advance(input: AdvanceZendeskImportRun): Promise<TaskOutcome> {
    const { logger } = this.deps;
    const ctx = this.contextOf(input);
    const found = await this.deps.runs.findById(input.runId);
    if (found.isNone()) {
      logger.warn('zendesk_import_run_missing', { runId: input.runId });
      return TaskOutcome.completed();
    }
    let run = found.unwrap();
    if (!run.isActive) return TaskOutcome.completed();
    if (run.cancelRequested) return this.close(run, ctx, (fresh) => fresh.cancel(ctx));
    if (run.runState === 'QUEUED') {
      const begun = await this.persist(run, (fresh) => fresh.begin(ctx).map(() => undefined));
      if (begun.kind !== 'SAVED') return this.notSaved(run, begun, ctx);
      run = begun.run;
      logger.info('zendesk_import_run_began', { runId: run.id, dryRun: run.dryRun, includeClosed: run.includeClosed });
    }

    const connection = await this.deps.connections.connectionFor(input.tenantId, { runId: run.id });
    if (connection.isErr()) return this.failRun(run, connection.unwrapErr(), ctx);
    const client = this.clientOf(run.id, connection.unwrap().connection);
    const attachments = new ZendeskAttachmentSource(client);
    const source = new ZendeskTicketSource({ client, mapping: connection.unwrap().mapping, attachments, pageSize: this.deps.pageSize ?? ZENDESK_COLLECT_PAGE });
    const importer = this.deps.importerFor(attachments);
    const createdSince = run.createdSince;
    const options = {
      includeClosed: run.includeClosed,
      ...(createdSince === undefined ? {} : { createdSince }),
      wasImported: (ticket: { readonly productId: string; readonly sourceId: string }) => importer.wasImported({ system: ImportSystem.ZENDESK, ...ticket }),
    };

    return run.phase === 'COLLECTING' ? this.collect(run, source, options, ctx, input) : this.importNext(run, source, importer, options, ctx, input);
  }

  private clientOf(runId: string, connection: ConstructorParameters<typeof ZendeskClient>[0]): ZendeskClient {
    const known = this.clients.get(runId);
    if (known !== undefined) return known;
    const client = new ZendeskClient(connection, {
      clock: this.deps.clock,
      waitOutRateLimits: false,
      ...(this.deps.sleep === undefined ? {} : { sleep: this.deps.sleep }),
      ...(this.deps.fetchImpl === undefined ? {} : { fetchImpl: this.deps.fetchImpl }),
    });
    this.clients.set(runId, client);
    return client;
  }

  /** The task ran out of attempts (a fault every time): the run fails for good instead of staying active with no task. */
  async giveUp(input: Omit<AdvanceZendeskImportRun, 'deferredSince'>): Promise<void> {
    const ctx = this.contextOf(input);
    const found = await this.deps.runs.findById(input.runId);
    if (found.isNone() || !found.unwrap().isActive) return;
    await this.failRun(found.unwrap(), 'RETRIES_EXHAUSTED', ctx);
  }

  /**
   * Asks the run to cancel (the `import zendesk` command, interrupted): the next batch closes it as CANCELLED. A stale write is tried again; false when the
   * run is missing, already finished, or the write is refused.
   */
  async requestCancel(input: Omit<AdvanceZendeskImportRun, 'deferredSince'>): Promise<boolean> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const found = await this.deps.runs.findById(input.runId);
      if (found.isNone() || !found.unwrap().isActive) return false;
      const persisted = await this.persist(found.unwrap(), (fresh) => fresh.requestCancel().map(() => undefined));
      if (persisted.kind !== 'STALE') return persisted.kind === 'SAVED';
    }
    return false;
  }

  private async collect(
    run: ZendeskImportRun,
    source: ZendeskTicketSource,
    options: Parameters<ZendeskTicketSource['page']>[1],
    ctx: DomainContext,
    input: AdvanceZendeskImportRun,
  ): Promise<TaskOutcome> {
    const page = await source.page(run.resumePosition, options);
    if (page.isErr()) return this.onFailure(run, page.unwrapErr(), ctx, input);
    const { tickets, afterCursor, endOfStream } = page.unwrap();
    const countOnly = tickets.filter((ticket) => ticket.leftOut !== undefined && COUNT_ONLY_SKIP_REASONS.has(ticket.leftOut));
    const kept = countOnly.length === 0 ? tickets : tickets.filter((ticket) => ticket.leftOut === undefined || !COUNT_ONLY_SKIP_REASONS.has(ticket.leftOut));
    let collected = 0;
    let leftOut = 0;
    const saved = await this.persist(run, async (fresh) => {
      const stored = await this.deps.items.addCollected(fresh.id, kept);
      collected = stored.length + countOnly.length;
      const leftOutCounts = tallyLeftOut([...stored, ...countOnly]);
      leftOut = Object.values(leftOutCounts).reduce((sum, count) => sum + count, 0);
      return fresh.recordPage({ cursor: afterCursor, endOfStream, collected, leftOut: leftOutCounts }, ctx.now);
    });
    if (saved.kind !== 'SAVED') return this.notSaved(run, saved, ctx);
    this.deps.logger.info('zendesk_import_run_page_collected', { runId: run.id, read: tickets.length, collected, leftOut, endOfStream });
    return TaskOutcome.rescheduled(ctx.now);
  }

  private async importNext(
    run: ZendeskImportRun,
    source: ZendeskTicketSource,
    importer: HistoricalTicketImporter,
    options: Parameters<ZendeskTicketSource['ticketById']>[1],
    ctx: DomainContext,
    input: AdvanceZendeskImportRun,
  ): Promise<TaskOutcome> {
    const pending = await this.deps.items.nextPending(run.id, this.batchSize);
    if (pending.length === 0) return this.close(run, ctx, (fresh) => fresh.complete(ctx));
    let current = run;
    for (const item of pending) {
      const loaded = await this.load(item, source, importer, run.dryRun, ctx, options);
      if (loaded.kind === 'FAILURE') return this.onFailure(current, loaded.failure, ctx, input);
      const { result } = loaded;
      let recorded = false;
      const saved = await this.persist(current, async (fresh) => {
        recorded = await this.deps.items.recordResult(fresh.id, item.zendeskId, result);
        if (!recorded) return Ok(undefined); // another run of the batch stored it first: its counters are counted
        return fresh.recordItem({ outcome: result.outcome, ...(result.reason === undefined ? {} : { reason: result.reason }), attachmentsSkipped: result.attachmentsSkipped?.length ?? 0, sideConversations: result.sideConversations ?? 0 }, ctx.now);
      });
      if (saved.kind !== 'SAVED') return this.notSaved(current, saved, ctx);
      current = saved.run;
      if (recorded) this.deps.logger.info('zendesk_import_run_item', { runId: run.id, zendeskId: item.zendeskId, outcome: result.outcome, ...(result.reason === undefined ? {} : { reason: result.reason }), ...(result.error === undefined ? {} : { error: result.error }) });
    }
    return TaskOutcome.rescheduled(ctx.now);
  }

  /** Asks Zendesk again for the ticket of an item and runs the use case on it: the item's result, or the failure of Zendesk that stops the batch. */
  private async load(
    item: ZendeskImportItem,
    source: ZendeskTicketSource,
    importer: HistoricalTicketImporter,
    dryRun: boolean,
    ctx: DomainContext,
    options: Parameters<ZendeskTicketSource['ticketById']>[1],
  ): Promise<Loaded> {
    const read = await source.ticketById(item.zendeskId, options);
    if (read.isErr()) return { kind: 'FAILURE', failure: read.unwrapErr() };
    const value = read.unwrap();
    if (value.kind === 'SKIPPED') return { kind: 'RESULT', result: { outcome: 'left_out', reason: value.reason } };
    const side = value.record.sideConversationCount > 0 ? { sideConversations: value.record.sideConversationCount } : {};
    const command: ImportHistoricalTicketCommand = { actor: ctx.actor, record: value.record, correlationId: ctx.correlationId };
    const result = dryRun ? await this.preview(importer, command) : await this.import(importer, command);
    return { kind: 'RESULT', result: { ...result, ...side } };
  }

  private async import(importer: HistoricalTicketImporter, command: ImportHistoricalTicketCommand): Promise<ZendeskImportItemResult> {
    let outcome = await importer.execute(command);
    for (let attempt = 1; outcome.isErr() && attempt < MAX_ATTEMPTS; attempt += 1) outcome = await importer.execute(command); // a lost race or a stale write may pass now
    if (outcome.isErr()) return { outcome: 'failed', error: outcome.unwrapErr().code };
    const done = outcome.unwrap();
    switch (done.outcome) {
      case 'imported':
      case 'updated':
        return {
          outcome: done.outcome,
          number: done.number,
          comments: done.comments,
          attachmentsSkipped: done.attachmentsSkipped.map((file) => ({ commentId: file.commentSourceId, fileName: file.fileName, reason: file.reason })),
        };
      case 'skipped':
        return { outcome: 'skipped', number: done.number, reason: done.reason };
      case 'rejected':
        return { outcome: 'rejected', reason: done.reason, ...(done.field === undefined ? {} : { field: done.field }) };
      case 'left_out':
        return leftOutOf(done);
    }
  }

  private async preview(importer: HistoricalTicketImporter, command: ImportHistoricalTicketCommand): Promise<ZendeskImportItemResult> {
    const previewed = await importer.preview(command);
    if (previewed.isErr()) return { outcome: 'failed', error: previewed.unwrapErr().code };
    const seen = previewed.unwrap();
    switch (seen.outcome) {
      case 'would_import':
        return { outcome: 'would_import', comments: seen.comments };
      case 'would_update':
        return { outcome: 'would_update', number: seen.number, comments: seen.comments };
      case 'skipped':
        return { outcome: 'skipped', number: seen.number, reason: seen.reason };
      case 'rejected':
        return { outcome: 'rejected', reason: seen.reason, ...(seen.field === undefined ? {} : { field: seen.field }) };
      case 'left_out':
        return leftOutOf(seen);
    }
  }

  /** Zendesk could not answer: a pause until it can (bounded), or the end of the run for an answer no pause repairs. */
  private async onFailure(run: ZendeskImportRun, failure: ZendeskFailure, ctx: DomainContext, input: AdvanceZendeskImportRun): Promise<TaskOutcome> {
    const status = 'status' in failure && failure.status !== undefined ? { status: failure.status } : {};
    if (failure.kind !== 'UNAVAILABLE') {
      this.deps.logger.warn('zendesk_import_run_zendesk_refused', { runId: run.id, kind: failure.kind, endpoint: failure.endpoint, ...status });
      return this.failRun(run, FAILURE_REASON_OF[failure.kind], ctx);
    }
    if (input.deferredSince !== undefined && ctx.now.getTime() - input.deferredSince.getTime() >= ZENDESK_PAUSE_LIMIT_MS) return this.failRun(run, 'RETRIES_EXHAUSTED', ctx);
    const waitMs = failure.retryAfterMs ?? UNAVAILABLE_PAUSE_MS;
    this.deps.logger.warn('zendesk_import_run_paused', { runId: run.id, endpoint: failure.endpoint, ...status, waitMs });
    return TaskOutcome.deferred(new Date(ctx.now.getTime() + waitMs));
  }

  private failRun(run: ZendeskImportRun, reason: ZendeskImportRunFailureReason, ctx: DomainContext): Promise<TaskOutcome> {
    return this.close(run, ctx, (fresh) => fresh.fail(reason, ctx));
  }

  /** A write that did not happen: a stale one runs the batch again at once; a refused one fails the run (`WRITE_REFUSED`). */
  private notSaved(run: ZendeskImportRun, persisted: Exclude<Persisted, { kind: 'SAVED' }>, ctx: DomainContext): Promise<TaskOutcome> {
    if (persisted.kind === 'STALE') return Promise.resolve(TaskOutcome.rescheduled(ctx.now));
    return this.close(run, ctx, (fresh) => fresh.fail('WRITE_REFUSED', ctx), { failWhenRefused: false });
  }

  /**
   * Ends the run (completed, failed or cancelled) and logs how. A stale write runs the batch again, which reads the run as it is now. A refused one fails the
   * run (`WRITE_REFUSED`); when even that is refused the task completes and the run is logged as left active, never rescheduled at once in a loop.
   */
  private async close(
    run: ZendeskImportRun,
    ctx: DomainContext,
    end: (fresh: ZendeskImportRun) => Result<void, unknown>,
    { failWhenRefused }: { readonly failWhenRefused: boolean } = { failWhenRefused: true },
  ): Promise<TaskOutcome> {
    const closed = await this.persist(run, end);
    if (closed.kind === 'STALE') return TaskOutcome.rescheduled(ctx.now);
    if (closed.kind === 'REFUSED') {
      if (failWhenRefused) return this.notSaved(run, closed, ctx);
      this.deps.logger.error('zendesk_import_run_left_active', { runId: run.id, error: closed.code });
      return TaskOutcome.completed();
    }
    this.clients.delete(run.id);
    const { state, counters, failureReason } = closed.run.toSnapshot();
    const sum = (counts: Readonly<Record<string, number>>): number => Object.values(counts).reduce((total, count) => total + count, 0);
    this.deps.logger.info('zendesk_import_run_finished', {
      runId: run.id,
      state,
      ...(failureReason === null ? {} : { reason: failureReason }),
      dryRun: run.dryRun,
      collected: counters.collected,
      imported: counters.imported,
      updated: counters.updated,
      skipped: sum(counters.skipped),
      rejected: sum(counters.rejected),
      leftOut: sum(counters.leftOut),
      failed: counters.failed,
      wouldImport: counters.wouldImport,
      wouldUpdate: counters.wouldUpdate,
    });
    return TaskOutcome.completed();
  }

  /**
   * Applies `change` to a fresh copy of the run and saves it, in ONE unit of work with whatever `change` writes (items): the work may run again after a
   * transient error, so it always starts from the run as it was loaded. Answers the run as saved; a stale write (`ConcurrencyError`: another batch moved
   * the run) apart from any other refusal (of the run's transition or of the store), which no new batch changes.
   */
  private async persist(run: ZendeskImportRun, change: (fresh: ZendeskImportRun) => Promise<Result<void, unknown>> | Result<void, unknown>): Promise<Persisted> {
    const snapshot = run.toSnapshot();
    let saved: ZendeskImportRun | undefined;
    const result = await this.deps.unitOfWork.run(async (): Promise<Result<void, unknown>> => {
      const fresh = ZendeskImportRun.fromSnapshot(snapshot);
      const changed = await change(fresh);
      if (changed.isErr()) return changed;
      const written = await this.deps.runs.save(fresh);
      if (written.isErr()) return Err(written.unwrapErr());
      saved = fresh;
      return Ok(undefined);
    });
    if (result.isErr() || saved === undefined) {
      const error = result.isErr() ? result.unwrapErr() : undefined;
      if (error instanceof ConcurrencyError) return { kind: 'STALE' };
      const code = (error as { code?: unknown } | undefined)?.code;
      const refusal = typeof code === 'string' ? code : 'unknown';
      this.deps.logger.warn('zendesk_import_run_write_refused', { runId: run.id, error: refusal });
      return { kind: 'REFUSED', code: refusal };
    }
    // The repository wrote version + 1: the next change of this batch is conditional on it.
    return { kind: 'SAVED', run: ZendeskImportRun.fromSnapshot({ ...saved.toSnapshot(), version: snapshot.version + 1 }) };
  }

  private contextOf(input: Pick<AdvanceZendeskImportRun, 'runId' | 'tenantId'>): DomainContext {
    const actor: ActorRef = { type: 'SYSTEM', tenantId: input.tenantId, reason: IMPORT_REASON };
    return this.deps.contexts.create({ actor, correlationId: input.runId });
  }
}

/** Left out by the import itself: its person was erased here (ADR-0191 §8), or it is not open there and was never imported. */
const leftOutOf = ({ reason }: ImportLeftOut): ZendeskImportItemResult => ({ outcome: 'left_out', reason: reason === 'erased' ? reason : ('not_open' satisfies ZendeskSkipReason) });
