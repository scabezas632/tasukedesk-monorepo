import type { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import { DEFAULT_PAGE_SIZE, pageBounds, pageOf } from '../../shared/application/page-query.js';
import type { PageQuery } from '../../shared/application/page-query.js';
import type { Scheduler } from '../../shared/application/scheduler.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ZendeskImportRun } from '../domain/zendesk-import-run.js';
import type { ZendeskImportItemOutcome, ZendeskImportRunSnapshot, ZendeskImportRunStart } from '../domain/zendesk-import-run.js';
import type { ZendeskImportRunRepository } from '../domain/zendesk-import-run.repository.js';
import { EMPTY_ZENDESK_IMPORT_MAPPING, ZendeskImportSetup } from '../domain/zendesk-import-setup.js';
import {
  InvalidZendeskImportRunError,
  ZendeskImportFinishedError,
  ZendeskImportRunAlreadyActiveError,
  ZendeskImportRunNotFoundError,
  ZendeskImportSetupIncompleteError,
  ZendeskNotConnectedError,
} from '../domain/zendesk-import.errors.js';
import type { InvalidZendeskImportSetupError, ZendeskImportRunStateError, ZendeskImportSetupRefusedError } from '../domain/zendesk-import.errors.js';
import { isZendeskId } from './ports/zendesk-import-item.repository.js';
import type { ZendeskImportItem, ZendeskImportItemPosition, ZendeskImportItemReader, ZendeskImportSkippedAttachment } from './ports/zendesk-import-item.repository.js';
import type { ZendeskImportRunReader } from './ports/zendesk-import-run.reader.js';
import { zendeskImportCleanupTaskOf, zendeskImportSweepTaskOf } from './zendesk-import-housekeeping.js';
import { zendeskImportRunTaskOf } from './zendesk-import-run-task.js';
import { allowedToImportFromZendesk, checkZendeskMapping, isFinishedForGood } from './zendesk-import-setup.js';
import type { ZendeskImportSetupDeps } from './zendesk-import-setup.js';

/**
 * A first pass without a created-since cutoff reads the export from its very beginning (Zendesk's incremental export takes a start time; 0 is the first
 * ticket). With a cutoff it starts there instead: the export answers the tickets UPDATED since that instant, which include every ticket created since.
 */
export const ZENDESK_IMPORT_FIRST_START = new Date(0);

export interface ZendeskImportRunsDeps extends Pick<ZendeskImportSetupDeps, 'setups' | 'connections' | 'products' | 'teams' | 'mailboxes' | 'statuses' | 'unitOfWork' | 'contexts'> {
  readonly runs: ZendeskImportRunRepository;
  readonly runReader: ZendeskImportRunReader;
  readonly items: ZendeskImportItemReader;
  readonly scheduler: Scheduler;
}

/** What the panel shows of a run (ADR-0079 §5): its progress and how it ended, never its cursor (the export's position stays in the server). */
export type ZendeskImportRunView = Omit<ZendeskImportRunSnapshot, 'version' | 'cursor' | 'start'> & {
  readonly start: { readonly kind: 'START_TIME'; readonly startTime: Date } | { readonly kind: 'CURSOR' };
};

/** One item as the panel's table shows it (ADR-0079 §5): ids, codes and counts, and the names of the files that were not imported. Never a subject or an address. */
export type ZendeskImportItemView = Pick<ZendeskImportItem, 'zendeskId' | 'outcome' | 'number' | 'comments' | 'reason' | 'field' | 'error' | 'sideConversations'> & {
  readonly attachmentsSkipped: readonly ZendeskImportSkippedAttachment[];
};

export const zendeskImportRunViewOf = (snapshot: ZendeskImportRunSnapshot): ZendeskImportRunView => {
  const { start } = snapshot;
  return {
    id: snapshot.id,
    state: snapshot.state,
    phase: snapshot.phase,
    dryRun: snapshot.dryRun,
    includeClosed: snapshot.includeClosed,
    start: start.kind === 'CURSOR' ? { kind: 'CURSOR' } : { kind: 'START_TIME', startTime: start.startTime },
    createdSince: snapshot.createdSince,
    startedBy: snapshot.startedBy,
    cancelRequested: snapshot.cancelRequested,
    queuedAt: snapshot.queuedAt,
    startedAt: snapshot.startedAt,
    finishedAt: snapshot.finishedAt,
    lastProgressAt: snapshot.lastProgressAt,
    failureReason: snapshot.failureReason,
    counters: snapshot.counters,
  };
};

const OPTIONAL_ITEM_FACTS = ['number', 'comments', 'reason', 'field', 'error', 'sideConversations'] as const;

const itemViewOf = (item: ZendeskImportItem): ZendeskImportItemView => {
  const facts: Record<string, unknown> = {};
  for (const key of OPTIONAL_ITEM_FACTS) if (item[key] !== undefined) facts[key] = item[key];
  return { zendeskId: item.zendeskId, outcome: item.outcome, ...facts, attachmentsSkipped: item.attachmentsSkipped.map((file) => ({ ...file })) };
};

/** A run of the organization by the id the caller typed (any letter case), or `ZENDESK_IMPORT_RUN_NOT_FOUND` (also for a value that is not an id). */
async function loadRun(runs: ZendeskImportRunRepository, runId: string): Promise<Result<ZendeskImportRun, ZendeskImportRunNotFoundError>> {
  const id = canonicalUuid(runId);
  if (id === undefined) return Err(new ZendeskImportRunNotFoundError());
  const found = await runs.findById(id);
  return found.isSome() ? Ok(found.unwrap()) : Err(new ZendeskImportRunNotFoundError());
}

export interface StartZendeskImportRunCommand {
  readonly actor: ActorRef;
  /** «Vista previa»: nothing is written to Tasuke, every ticket is reported as it would be. */
  readonly dryRun: boolean;
  /** «Incluir cerrados» (ADR-0079 «Preguntas abiertas» 4): off unless asked. */
  readonly includeClosed?: boolean;
  /**
   * «Importar tickets creados desde»: only tickets created at or after it (ADR-0079 «Actualización (2026-10-25)»). A first pass (or a preview) starts the
   * export there; a cutover pass inherits the cutoff of the import it resumes, and refuses another one.
   */
  readonly createdSince?: Date;
  readonly correlationId?: string;
}

export interface StartedZendeskImportRun {
  readonly run: ZendeskImportRunView;
  /** The run whose saved cursor this one resumes from (the cutover pass, ADR-0079 §6); null when it reads the export from the beginning. */
  readonly resumedFromRunId: string | null;
}

export type StartZendeskImportRunError =
  | InsufficientRoleError
  | ZendeskNotConnectedError
  | ZendeskImportSetupIncompleteError
  | ZendeskImportFinishedError
  | ZendeskImportSetupRefusedError
  | ZendeskImportRunAlreadyActiveError
  | InvalidZendeskImportRunError
  | ConcurrencyError;

/**
 * ADR-0079 §4, §6: the organization administrator starts a preview or an import. It needs the connection and a setup with a brand that Tasuke still accepts
 * (a mailbox may have been disconnected since it was saved), and no other active run. An import after a complete one resumes from that run's saved cursor
 * (the cutover pass), with that run's created-since cutoff; a first import and every preview read the export from its beginning, or from the cutoff asked for. The run and its first batch (`ticketing.zendesk-import-run`) are
 * written in one unit of work with the organization's sweep and item cleanup, so a run is never queued without the task that advances it. The administrator is who started it.
 */
export class StartZendeskImportRun {
  constructor(private readonly deps: ZendeskImportRunsDeps) {}

  async execute(command: StartZendeskImportRunCommand): Promise<Result<StartedZendeskImportRun, StartZendeskImportRunError>> {
    const permitted = allowedToImportFromZendesk(command.actor);
    if (permitted.isErr()) return permitted;
    const connection = await this.deps.connections.find();
    if (connection.isNone() || !connection.unwrap().isConnected) return Err(new ZendeskNotConnectedError());
    const found = await this.deps.setups.find();
    if (found.isNone()) return Err(new ZendeskImportSetupIncompleteError());
    const setup = found.unwrap();
    if (await isFinishedForGood(setup, this.deps.connections)) return Err(new ZendeskImportFinishedError());
    if (!setup.isComplete) return Err(new ZendeskImportSetupIncompleteError());
    const checked = await checkZendeskMapping(this.deps, setup.mapping);
    if (checked.isErr()) return checked;
    if ((await this.deps.runs.findActive()).isSome()) return Err(new ZendeskImportRunAlreadyActiveError());

    const includeClosed = command.includeClosed ?? false;
    let resumeFrom: { readonly runId: string; readonly cursor: string; readonly createdSince: Date | null } | undefined;
    if (!command.dryRun) {
      // Only from an import with the same «incluir cerrados»: the other one skipped (or took) the closed tickets before its cursor.
      const last = await this.deps.runReader.lastCompleteImport(includeClosed);
      const cursor = last.isSome() ? last.unwrap().cursor : null;
      if (last.isSome() && cursor !== null) resumeFrom = { runId: last.unwrap().id, cursor, createdSince: last.unwrap().createdSince };
    }
    const createdSince = resumeFrom === undefined ? command.createdSince : (resumeFrom.createdSince ?? undefined);
    // A cutover pass reads on from where the import it resumes stopped: with another cutoff, the tickets before its cursor would follow the other rule.
    if (resumeFrom !== undefined && command.createdSince !== undefined && command.createdSince.getTime() !== resumeFrom.createdSince?.getTime()) {
      return Err(new InvalidZendeskImportRunError('createdSince', 'DIFFERS_FROM_RESUMED_RUN'));
    }
    const start: ZendeskImportRunStart =
      resumeFrom === undefined ? { kind: 'START_TIME', startTime: createdSince ?? ZENDESK_IMPORT_FIRST_START } : { kind: 'CURSOR', cursor: resumeFrom.cursor };
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const queued = ZendeskImportRun.queue({ dryRun: command.dryRun, includeClosed, start, ...(createdSince === undefined ? {} : { createdSince }) }, ctx);
    if (queued.isErr()) return queued;
    const run = queued.unwrap();
    const saved = await this.deps.unitOfWork.run(async (): Promise<Result<void, StartZendeskImportRunError>> => {
      const open = await this.stillOpen();
      if (open.isErr()) return open;
      const written = await this.deps.runs.save(run);
      if (written.isErr()) return written;
      await this.deps.scheduler.schedule(zendeskImportRunTaskOf(run.id, ctx.now));
      await this.deps.scheduler.schedule(zendeskImportSweepTaskOf(run.id, ctx.now));
      await this.deps.scheduler.schedule(zendeskImportCleanupTaskOf(ctx.now));
      return Ok(undefined);
    });
    if (saved.isErr()) return saved;
    return Ok({ run: zendeskImportRunViewOf(run.toSnapshot()), resumedFromRunId: resumeFrom?.runId ?? null });
  }

  /**
   * The checks again, inside the unit of work that queues the run: «Terminar migración» may have committed since the checks above. The setup is written back
   * (its version only), so a finish that commits at the same time conflicts with this unit of work instead of both passing.
   */
  private async stillOpen(): Promise<Result<void, ZendeskNotConnectedError | ZendeskImportSetupIncompleteError | ZendeskImportFinishedError | ConcurrencyError>> {
    const connection = await this.deps.connections.find();
    if (connection.isNone() || !connection.unwrap().isConnected) return Err(new ZendeskNotConnectedError());
    const found = await this.deps.setups.find();
    if (found.isNone()) return Err(new ZendeskImportSetupIncompleteError());
    if (await isFinishedForGood(found.unwrap(), this.deps.connections)) return Err(new ZendeskImportFinishedError());
    return this.deps.setups.save(found.unwrap());
  }
}

/** ADR-0079 §5: the run the panel opens on: the active one, else the newest, else null. Another administrator sees the same one. */
export class GetCurrentZendeskImportRun {
  constructor(private readonly deps: Pick<ZendeskImportRunsDeps, 'runs' | 'runReader'>) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<ZendeskImportRunView | null, InsufficientRoleError>> {
    const permitted = allowedToImportFromZendesk(query.actor);
    if (permitted.isErr()) return permitted;
    const active = await this.deps.runs.findActive();
    if (active.isSome()) return Ok(zendeskImportRunViewOf(active.unwrap().toSnapshot()));
    const latest = await this.deps.runReader.latest();
    return Ok(latest.isSome() ? zendeskImportRunViewOf(latest.unwrap()) : null);
  }
}

/** One run of the organization by id. */
export class GetZendeskImportRun {
  constructor(private readonly deps: Pick<ZendeskImportRunsDeps, 'runs'>) {}

  async execute(query: { readonly actor: ActorRef; readonly runId: string }): Promise<Result<ZendeskImportRunView, InsufficientRoleError | ZendeskImportRunNotFoundError>> {
    const permitted = allowedToImportFromZendesk(query.actor);
    if (permitted.isErr()) return permitted;
    const loaded = await loadRun(this.deps.runs, query.runId);
    if (loaded.isErr()) return loaded;
    return Ok(zendeskImportRunViewOf(loaded.unwrap().toSnapshot()));
  }
}

export type RequestZendeskImportRunCancelError = InsufficientRoleError | ZendeskImportRunNotFoundError | ZendeskImportRunStateError | ConcurrencyError;

/**
 * ADR-0079 §4: any administrator of the organization asks an active run to cancel; the next batch closes it as CANCELLED, keeping what was imported. Asking
 * again is harmless; a finished run refuses (`ZENDESK_IMPORT_RUN_STATE_CONFLICT`). Answers the run as it is now.
 */
export class RequestZendeskImportRunCancel {
  constructor(private readonly deps: Pick<ZendeskImportRunsDeps, 'runs' | 'unitOfWork'>) {}

  async execute(command: { readonly actor: ActorRef; readonly runId: string }): Promise<Result<ZendeskImportRunView, RequestZendeskImportRunCancelError>> {
    const permitted = allowedToImportFromZendesk(command.actor);
    if (permitted.isErr()) return permitted;
    const loaded = await loadRun(this.deps.runs, command.runId);
    if (loaded.isErr()) return loaded;
    const run = loaded.unwrap();
    const requested = run.requestCancel();
    if (requested.isErr()) return requested;
    if (requested.unwrap()) {
      const saved = await this.deps.unitOfWork.run(async (): Promise<Result<void, ConcurrencyError | ZendeskImportRunAlreadyActiveError>> => this.deps.runs.save(run));
      if (saved.isErr()) {
        const error = saved.unwrapErr();
        if (error instanceof ZendeskImportRunAlreadyActiveError) throw new Error('A cancel request was refused as a second active run', { cause: error });
        return Err(error);
      }
    }
    return Ok(zendeskImportRunViewOf(run.toSnapshot()));
  }
}

/** ADR-0079 §5: the runs of the organization, newest first, a page at a time (25 by default, 1 to 100). */
export class ListZendeskImportRuns {
  constructor(private readonly deps: Pick<ZendeskImportRunsDeps, 'runReader'>) {}

  async execute(query: { readonly actor: ActorRef } & PageQuery): Promise<Result<{ readonly items: readonly ZendeskImportRunView[]; readonly nextCursor: string | null }, InsufficientRoleError | InvalidListQueryError>> {
    const permitted = allowedToImportFromZendesk(query.actor);
    if (permitted.isErr()) return permitted;
    const bounds = pageBounds(query);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const rows = await this.deps.runReader.list(bounds.after, bounds.limit + 1);
    const page = pageOf(rows, bounds.limit);
    return Ok({ items: page.items.map(zendeskImportRunViewOf), nextCursor: page.nextCursor });
  }
}

const MAX_ITEM_CURSOR = 200;

/** The cursor of the items of a run: where the previous page ended (creation time and Zendesk id). Opaque and unsigned, like every cursor: it carries a position only. */
export const encodeItemCursor = (position: ZendeskImportItemPosition): string => Buffer.from(JSON.stringify([position.createdAt.toISOString(), position.zendeskId])).toString('base64url');

function decodeItemCursor(text: string): ZendeskImportItemPosition | undefined {
  if (text === '' || text.length > MAX_ITEM_CURSOR || !/^[A-Za-z0-9_-]+$/.test(text)) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed) || parsed.length !== 2) return undefined;
  const [at, zendeskId] = parsed as [unknown, unknown];
  if (typeof at !== 'string' || typeof zendeskId !== 'string' || !isZendeskId(zendeskId)) return undefined;
  const createdAt = new Date(at);
  return Number.isNaN(createdAt.getTime()) ? undefined : { createdAt, zendeskId };
}

export interface ListZendeskImportItemsQuery extends PageQuery {
  readonly actor: ActorRef;
  readonly runId: string;
  readonly outcome?: ZendeskImportItemOutcome | undefined;
  readonly reason?: string | undefined;
}

/** ADR-0079 §5: the items of a run in the order of the import, filtered by outcome (and reason), a page at a time: the table of the run's screen. */
export class ListZendeskImportItems {
  constructor(private readonly deps: Pick<ZendeskImportRunsDeps, 'runs' | 'items'>) {}

  async execute(
    query: ListZendeskImportItemsQuery,
  ): Promise<Result<{ readonly items: readonly ZendeskImportItemView[]; readonly nextCursor: string | null }, InsufficientRoleError | ZendeskImportRunNotFoundError | InvalidListQueryError>> {
    const permitted = allowedToImportFromZendesk(query.actor);
    if (permitted.isErr()) return permitted;
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) return Err(new InvalidListQueryError('limit'));
    const after = query.cursor === undefined ? undefined : decodeItemCursor(query.cursor);
    if (query.cursor !== undefined && after === undefined) return Err(new InvalidListQueryError('cursor'));
    const loaded = await loadRun(this.deps.runs, query.runId);
    if (loaded.isErr()) return loaded;
    const filter = { ...(query.outcome === undefined ? {} : { outcome: query.outcome }), ...(query.reason === undefined ? {} : { reason: query.reason }) };
    const rows = await this.deps.items.listAfter(loaded.unwrap().id, after, limit + 1, filter);
    const shown = rows.slice(0, limit);
    const last = shown.at(-1);
    return Ok({ items: shown.map(itemViewOf), nextCursor: rows.length > limit && last !== undefined ? encodeItemCursor(last) : null });
  }
}

/** A run and its items, read a page at a time, for the report (JSON or CSV) its adapter streams. */
export interface ZendeskImportReportSource {
  readonly run: ZendeskImportRunSnapshot;
  pages(pageSize: number): AsyncIterable<readonly ZendeskImportItem[]>;
}

/** ADR-0079 §5: the report of a run (finished or still going) for whoever may run the import: the run and its items, never read whole into memory. */
export class OpenZendeskImportReport {
  constructor(private readonly deps: Pick<ZendeskImportRunsDeps, 'runs' | 'items'>) {}

  async execute(query: { readonly actor: ActorRef; readonly runId: string }): Promise<Result<ZendeskImportReportSource, InsufficientRoleError | ZendeskImportRunNotFoundError>> {
    const permitted = allowedToImportFromZendesk(query.actor);
    if (permitted.isErr()) return permitted;
    const loaded = await loadRun(this.deps.runs, query.runId);
    if (loaded.isErr()) return loaded;
    const run = loaded.unwrap().toSnapshot();
    const items = this.deps.items;
    return Ok({
      run,
      async *pages(pageSize: number): AsyncIterable<readonly ZendeskImportItem[]> {
        let after: ZendeskImportItemPosition | undefined;
        for (;;) {
          const page = await items.listAfter(run.id, after, pageSize);
          if (page.length > 0) yield page;
          const last = page.at(-1);
          if (page.length < pageSize || last === undefined) return;
          after = { createdAt: last.createdAt, zendeskId: last.zendeskId };
        }
      },
    });
  }
}

export type FinishZendeskImportError = InsufficientRoleError | ZendeskImportRunAlreadyActiveError | InvalidZendeskImportSetupError | ConcurrencyError;

/**
 * ADR-0079 §7: «Terminar migración». Refused while a run is active. In one unit of work the connection is disconnected (its sealed token deleted,
 * `ticketing.zendesk-import-disconnected`) and the setup is marked finished (`ticketing.zendesk-import-finished`; an organization that never saved one gets an
 * empty finished setup). The mapping and the runs stay as read-only history; importing again needs a new connection. Finishing again changes nothing.
 */
export class FinishZendeskImport {
  constructor(private readonly deps: Pick<ZendeskImportRunsDeps, 'runs' | 'setups' | 'connections' | 'unitOfWork' | 'contexts'>) {}

  async execute(command: { readonly actor: ActorRef; readonly correlationId?: string }): Promise<Result<void, FinishZendeskImportError>> {
    const permitted = allowedToImportFromZendesk(command.actor);
    if (permitted.isErr()) return permitted;
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.deps.unitOfWork.run(async (): Promise<Result<void, FinishZendeskImportError>> => {
      // Inside the unit of work: a run queued since the request began must stop the finish (the start writes the setup this unit of work writes too).
      if ((await this.deps.runs.findActive()).isSome()) return Err(new ZendeskImportRunAlreadyActiveError());
      const connection = await this.deps.connections.find();
      if (connection.isSome() && connection.unwrap().disconnect(ctx)) {
        const disconnected = await this.deps.connections.save(connection.unwrap());
        if (disconnected.isErr()) return disconnected;
      }
      const found = await this.deps.setups.find();
      let setup: ZendeskImportSetup;
      if (found.isSome()) setup = found.unwrap();
      else {
        const defined = ZendeskImportSetup.define(EMPTY_ZENDESK_IMPORT_MAPPING, 'EDITOR', ctx);
        if (defined.isErr()) return defined;
        setup = defined.unwrap();
        setup.pullEvents(); // an empty mapping nobody saved: only the end of the migration is a fact
      }
      if (!setup.finish(ctx) && found.isSome()) return Ok(undefined);
      return this.deps.setups.save(setup);
    });
  }
}
