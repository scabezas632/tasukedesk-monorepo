import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidZendeskImportRunError, ZendeskImportRunStateError } from './zendesk-import.errors.js';
import type { ZendeskImportRunTransition } from './zendesk-import.errors.js';

/** ADR-0079 §8: a run was queued (by an administrator from the panel, or by the system for the command). */
export const ZENDESK_IMPORT_RUN_STARTED = 'ticketing.zendesk-import-run-started';
/** ADR-0079 §8: a run finished, with its state and its counters as totals. */
export const ZENDESK_IMPORT_RUN_FINISHED = 'ticketing.zendesk-import-run-finished';

const AGGREGATE_TYPE = 'ZendeskImportRun';

/** ADR-0079 §4. QUEUED and RUNNING are the active states: one active run per organization. */
export const ZendeskImportRunState = { QUEUED: 'QUEUED', RUNNING: 'RUNNING', COMPLETED: 'COMPLETED', FAILED: 'FAILED', CANCELLED: 'CANCELLED' } as const;
export type ZendeskImportRunState = (typeof ZendeskImportRunState)[keyof typeof ZendeskImportRunState];
export const ACTIVE_ZENDESK_IMPORT_RUN_STATES: readonly ZendeskImportRunState[] = [ZendeskImportRunState.QUEUED, ZendeskImportRunState.RUNNING];

/** ADR-0079 §4: first the export is collected into items (one page per batch), then the items are imported in order of creation. */
export const ZendeskImportRunPhase = { COLLECTING: 'COLLECTING', IMPORTING: 'IMPORTING' } as const;
export type ZendeskImportRunPhase = (typeof ZendeskImportRunPhase)[keyof typeof ZendeskImportRunPhase];

/** Where the export starts: a time for a first pass, or the cursor an earlier run saved (the cutover pass, ADR-0079 §6). */
export type ZendeskImportRunStart = { readonly kind: 'START_TIME'; readonly startTime: Date } | { readonly kind: 'CURSOR'; readonly cursor: string };

/** Who queued the run: an administrator of the organization from the panel, or the system for the `import zendesk` command. */
export type ZendeskImportRunStarter = { readonly kind: 'AGENT'; readonly agentId: string } | { readonly kind: 'SYSTEM' };

/** Why a run failed: a closed set of codes, never a provider message (golden rule 7). */
export const ZENDESK_IMPORT_RUN_FAILURE_REASONS = [
  'ZENDESK_UNAUTHORIZED',
  'ZENDESK_FORBIDDEN',
  'ZENDESK_NOT_FOUND',
  'ZENDESK_REJECTED',
  'ZENDESK_MALFORMED',
  'ZENDESK_TOO_LARGE',
  'ZENDESK_UNAVAILABLE',
  'CONNECTION_UNAVAILABLE',
  /** The saved mapping is not one a run can read (saved before the panel checked it the way a run reads it): the organization saves it again. */
  'MAPPING_INVALID',
  'RETRIES_EXHAUSTED',
  /** A write of the run was refused for a reason a new batch does not change (not a stale write): the run ends instead of looping. */
  'WRITE_REFUSED',
  /** Nobody drives the run any more (its task is gone, or a command was killed): the stale-run sweep ended it. */
  'ABANDONED',
] as const;
export type ZendeskImportRunFailureReason = (typeof ZENDESK_IMPORT_RUN_FAILURE_REASONS)[number];

/** The outcome of one item of the run, as the report names it (ADR-0078 §1): `pending` until the import phase handles it. */
export type ZendeskImportItemOutcome = 'pending' | 'imported' | 'updated' | 'skipped' | 'rejected' | 'left_out' | 'failed' | 'would_import' | 'would_update';

/**
 * The progress of a run (ADR-0079 §5), kept in the database. `collected`: every ticket of the export the collection read (left out ones included, also the
 * ones of an unmapped brand or created before the cutoff, which are counted with no item); `skipped`,
 * `rejected` and `leftOut` by reason code; `attachmentsSkipped`: files that were not imported; `sideConversations`: tickets that have side conversations
 * (which the import does not bring).
 */
export interface ZendeskImportRunCounters {
  readonly collected: number;
  readonly imported: number;
  readonly updated: number;
  readonly skipped: Readonly<Record<string, number>>;
  readonly rejected: Readonly<Record<string, number>>;
  readonly leftOut: Readonly<Record<string, number>>;
  readonly failed: number;
  readonly wouldImport: number;
  readonly wouldUpdate: number;
  readonly attachmentsSkipped: number;
  readonly sideConversations: number;
}

export const EMPTY_ZENDESK_IMPORT_RUN_COUNTERS: ZendeskImportRunCounters = Object.freeze({
  collected: 0,
  imported: 0,
  updated: 0,
  skipped: Object.freeze({}),
  rejected: Object.freeze({}),
  leftOut: Object.freeze({}),
  failed: 0,
  wouldImport: 0,
  wouldUpdate: 0,
  attachmentsSkipped: 0,
  sideConversations: 0,
});

export interface ZendeskImportRunSnapshot {
  id: string;
  version: number;
  dryRun: boolean;
  /** Solved and closed tickets too (ADR-0079 «Preguntas abiertas» 4: an advanced option, off by default). */
  includeClosed: boolean;
  start: ZendeskImportRunStart;
  /**
   * Only tickets created at or after this instant are imported (or refreshed); older ones are left out as `created_before_start`. Null: no cutoff (a run
   * stored before the cutoff existed reads as one without it). A cutover pass carries the cutoff of the pass it resumes.
   */
  createdSince: Date | null;
  /** The last cursor of the export every ticket before which was collected; null until the first page with one. */
  cursor: string | null;
  state: ZendeskImportRunState;
  phase: ZendeskImportRunPhase;
  counters: ZendeskImportRunCounters;
  startedBy: ZendeskImportRunStarter;
  /** An administrator asked to cancel it: the next batch closes it as CANCELLED, keeping what was imported (ADR-0079 §4). */
  cancelRequested: boolean;
  queuedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  /** When it last moved (queued, began, a page, an item, its end): the stale-run sweep reads it to tell a run still progressing from an abandoned one. */
  lastProgressAt: Date;
  failureReason: ZendeskImportRunFailureReason | null;
}

export interface ZendeskImportRunQueueRequest {
  readonly dryRun: boolean;
  readonly includeClosed: boolean;
  readonly start: ZendeskImportRunStart;
  /** The created-since cutoff (absent: none). Never later than the moment the run is queued. */
  readonly createdSince?: Date;
}

/** One page of the export, collected: its cursor (null when the last page has none), whether it ended the export, and the items it stored. */
export interface CollectedPage {
  readonly cursor: string | null;
  readonly endOfStream: boolean;
  /** The tickets this page counts: the items it stored for the first time (left out ones included) and the left out ones counted with no item. */
  readonly collected: number;
  /** Of those, the ones left out at collection, by reason. */
  readonly leftOut: Readonly<Record<string, number>>;
}

/** The outcome stored for one item in the import phase, with what the counters need of it. */
export interface ItemTally {
  readonly outcome: Exclude<ZendeskImportItemOutcome, 'pending'>;
  readonly reason?: string;
  readonly attachmentsSkipped: number;
  readonly sideConversations: number;
}

const copyStart = (start: ZendeskImportRunStart): ZendeskImportRunStart => (start.kind === 'CURSOR' ? { ...start } : { kind: 'START_TIME', startTime: new Date(start.startTime) });
const copyCounters = (c: ZendeskImportRunCounters): ZendeskImportRunCounters => ({ ...c, skipped: { ...c.skipped }, rejected: { ...c.rejected }, leftOut: { ...c.leftOut } });
const copyOf = (s: ZendeskImportRunSnapshot): ZendeskImportRunSnapshot => ({
  ...s,
  start: copyStart(s.start),
  createdSince: s.createdSince === null ? null : new Date(s.createdSince),
  counters: copyCounters(s.counters),
  startedBy: { ...s.startedBy },
  queuedAt: new Date(s.queuedAt),
  startedAt: s.startedAt === null ? null : new Date(s.startedAt),
  finishedAt: s.finishedAt === null ? null : new Date(s.finishedAt),
  lastProgressAt: new Date(s.lastProgressAt),
});

const plus = (counts: Readonly<Record<string, number>>, more: Readonly<Record<string, number>>): Record<string, number> => {
  const sum: Record<string, number> = { ...counts };
  for (const [key, count] of Object.entries(more)) sum[key] = (sum[key] ?? 0) + count;
  return sum;
};
const total = (counts: Readonly<Record<string, number>>): number => Object.values(counts).reduce((sum, count) => sum + count, 0);

function starterOf(ctx: DomainContext): ZendeskImportRunStarter | undefined {
  if (ctx.actor.type === 'AGENT') return { kind: 'AGENT', agentId: ctx.actor.agentId };
  return ctx.actor.type === 'SYSTEM' ? { kind: 'SYSTEM' } : undefined;
}

/**
 * A run of the Zendesk import (ADR-0079 §4): «vista previa» (`dryRun`) or «importar», advanced in batches by the scheduler task
 * `ticketing.zendesk-import-run`. It holds the progress the panel shows (state, phase, counters) and the cursor of the export, never the tickets: those
 * are the items of `zendesk_import_items`. Whether the actor may start or cancel it is the use case's (`isTenantAdmin`); the one-active-run rule is the
 * repository's unique index. Events carry ids, closed words and numbers only (golden rule 7).
 */
export class ZendeskImportRun extends AggregateRoot<string> {
  private constructor(private state: ZendeskImportRunSnapshot) {
    super(state.id, state.version);
  }

  static queue(input: ZendeskImportRunQueueRequest, ctx: DomainContext): Result<ZendeskImportRun, InvalidZendeskImportRunError> {
    const start = input.start;
    if (start.kind === 'CURSOR' ? start.cursor.trim() === '' : Number.isNaN(start.startTime.getTime())) return Err(new InvalidZendeskImportRunError('start'));
    const startedBy = starterOf(ctx);
    if (startedBy === undefined) return Err(new InvalidZendeskImportRunError('startedBy'));
    const { createdSince } = input;
    if (createdSince !== undefined && Number.isNaN(createdSince.getTime())) return Err(new InvalidZendeskImportRunError('createdSince', 'NOT_A_DATE'));
    if (createdSince !== undefined && createdSince.getTime() > ctx.now.getTime()) return Err(new InvalidZendeskImportRunError('createdSince', 'IN_THE_FUTURE'));
    const run = new ZendeskImportRun({
      id: ctx.nextId(),
      version: 0,
      dryRun: input.dryRun,
      includeClosed: input.includeClosed,
      start: copyStart(start),
      createdSince: createdSince === undefined ? null : new Date(createdSince),
      cursor: null,
      state: ZendeskImportRunState.QUEUED,
      phase: ZendeskImportRunPhase.COLLECTING,
      counters: copyCounters(EMPTY_ZENDESK_IMPORT_RUN_COUNTERS),
      startedBy,
      cancelRequested: false,
      queuedAt: ctx.now,
      startedAt: null,
      finishedAt: null,
      lastProgressAt: ctx.now,
      failureReason: null,
    });
    const payload = { runId: run.id, dryRun: input.dryRun, includeClosed: input.includeClosed, from: start.kind, startedBy: startedBy.kind };
    run.record(eventOf(ZENDESK_IMPORT_RUN_STARTED, run.ref(), payload, ctx));
    return Ok(run);
  }

  static fromSnapshot(snapshot: ZendeskImportRunSnapshot): ZendeskImportRun {
    return new ZendeskImportRun(copyOf(snapshot));
  }

  get runState(): ZendeskImportRunState {
    return this.state.state;
  }

  get phase(): ZendeskImportRunPhase {
    return this.state.phase;
  }

  get dryRun(): boolean {
    return this.state.dryRun;
  }

  get includeClosed(): boolean {
    return this.state.includeClosed;
  }

  /** The created-since cutoff of the run: the collection leaves out the tickets created before it. Undefined: none. */
  get createdSince(): Date | undefined {
    return this.state.createdSince === null ? undefined : new Date(this.state.createdSince);
  }

  get cancelRequested(): boolean {
    return this.state.cancelRequested;
  }

  get lastProgressAt(): Date {
    return new Date(this.state.lastProgressAt);
  }

  /** Who queued it: an administrator from the panel (a task drives it) or the system for the command (driven in the foreground, no task). */
  get startedBy(): ZendeskImportRunStarter {
    return { ...this.state.startedBy };
  }

  get isActive(): boolean {
    return ACTIVE_ZENDESK_IMPORT_RUN_STATES.includes(this.state.state);
  }

  /** Where the collection reads the next page: the saved cursor, else the start of the run. */
  get resumePosition(): { readonly startTime: Date } | { readonly cursor: string } {
    if (this.state.cursor !== null) return { cursor: this.state.cursor };
    return this.state.start.kind === 'CURSOR' ? { cursor: this.state.start.cursor } : { startTime: new Date(this.state.start.startTime) };
  }

  /** QUEUED → RUNNING, collecting. Ok(false) when it is running already (a batch repeated after a lost lease). */
  begin(ctx: DomainContext): Result<boolean, ZendeskImportRunStateError> {
    if (this.state.state === ZendeskImportRunState.RUNNING) return Ok(false);
    if (this.state.state !== ZendeskImportRunState.QUEUED) return this.refuse('BEGIN');
    this.state = { ...this.state, state: ZendeskImportRunState.RUNNING, startedAt: ctx.now, lastProgressAt: ctx.now };
    return Ok(true);
  }

  /** One page of the export was collected (`at`): its items are counted, its cursor saved, and the end of the export starts the import phase. */
  recordPage(page: CollectedPage, at: Date): Result<void, ZendeskImportRunStateError> {
    if (this.state.state !== ZendeskImportRunState.RUNNING || this.state.phase !== ZendeskImportRunPhase.COLLECTING) return this.refuse('RECORD_PAGE');
    const counters = this.state.counters;
    this.state = {
      ...this.state,
      lastProgressAt: at,
      cursor: page.cursor ?? this.state.cursor,
      phase: page.endOfStream ? ZendeskImportRunPhase.IMPORTING : ZendeskImportRunPhase.COLLECTING,
      counters: { ...counters, collected: counters.collected + page.collected, leftOut: plus(counters.leftOut, page.leftOut) },
    };
    return Ok(undefined);
  }

  /** The outcome of one item of the import phase (`at`), counted. */
  recordItem(item: ItemTally, at: Date): Result<void, ZendeskImportRunStateError> {
    if (this.state.state !== ZendeskImportRunState.RUNNING || this.state.phase !== ZendeskImportRunPhase.IMPORTING) return this.refuse('RECORD_ITEM');
    const c = this.state.counters;
    const reason = item.reason ?? 'unknown';
    const next = {
      ...c,
      attachmentsSkipped: c.attachmentsSkipped + item.attachmentsSkipped,
      sideConversations: c.sideConversations + (item.sideConversations > 0 ? 1 : 0),
    };
    switch (item.outcome) {
      case 'imported':
        next.imported += 1;
        break;
      case 'updated':
        next.updated += 1;
        break;
      case 'would_import':
        next.wouldImport += 1;
        break;
      case 'would_update':
        next.wouldUpdate += 1;
        break;
      case 'failed':
        next.failed += 1;
        break;
      case 'skipped':
        next.skipped = plus(c.skipped, { [reason]: 1 });
        break;
      case 'rejected':
        next.rejected = plus(c.rejected, { [reason]: 1 });
        break;
      case 'left_out':
        next.leftOut = plus(c.leftOut, { [reason]: 1 });
        break;
    }
    this.state = { ...this.state, counters: next, lastProgressAt: at };
    return Ok(undefined);
  }

  /** Every item was handled: COMPLETED. Only while importing. */
  complete(ctx: DomainContext): Result<void, ZendeskImportRunStateError> {
    if (this.state.state !== ZendeskImportRunState.RUNNING || this.state.phase !== ZendeskImportRunPhase.IMPORTING) return this.refuse('COMPLETE');
    this.finish(ZendeskImportRunState.COMPLETED, null, ctx);
    return Ok(undefined);
  }

  fail(reason: ZendeskImportRunFailureReason, ctx: DomainContext): Result<void, ZendeskImportRunStateError> {
    if (!this.isActive) return this.refuse('FAIL');
    this.finish(ZendeskImportRunState.FAILED, reason, ctx);
    return Ok(undefined);
  }

  /** Closes the run as CANCELLED (the batch that found the request, or a run cancelled before it began). What was imported stays. */
  cancel(ctx: DomainContext): Result<void, ZendeskImportRunStateError> {
    if (!this.isActive) return this.refuse('CANCEL');
    this.finish(ZendeskImportRunState.CANCELLED, null, ctx);
    return Ok(undefined);
  }

  /** Marks the run for cancellation (ADR-0079 §4). Ok(false) when it was marked already. */
  requestCancel(): Result<boolean, ZendeskImportRunStateError> {
    if (!this.isActive) return this.refuse('REQUEST_CANCEL');
    if (this.state.cancelRequested) return Ok(false);
    this.state = { ...this.state, cancelRequested: true };
    return Ok(true);
  }

  toSnapshot(): ZendeskImportRunSnapshot {
    return copyOf({ ...this.state, version: this.version });
  }

  private finish(state: ZendeskImportRunState, failureReason: ZendeskImportRunFailureReason | null, ctx: DomainContext): void {
    this.state = { ...this.state, state, failureReason, finishedAt: ctx.now, lastProgressAt: ctx.now };
    const c = this.state.counters;
    const counters = {
      collected: c.collected,
      imported: c.imported,
      updated: c.updated,
      skipped: total(c.skipped),
      rejected: total(c.rejected),
      leftOut: total(c.leftOut),
      failed: c.failed,
      wouldImport: c.wouldImport,
      wouldUpdate: c.wouldUpdate,
      attachmentsSkipped: c.attachmentsSkipped,
      sideConversations: c.sideConversations,
    };
    this.record(eventOf(ZENDESK_IMPORT_RUN_FINISHED, this.ref(), { runId: this.id, status: state, dryRun: this.state.dryRun, reason: failureReason, counters }, ctx));
  }

  private refuse(transition: ZendeskImportRunTransition): Result<never, ZendeskImportRunStateError> {
    return Err(new ZendeskImportRunStateError(transition, this.state.state));
  }

  private ref() {
    return { type: AGGREGATE_TYPE, id: this.id, productId: null };
  }
}
