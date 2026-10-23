import type { AppLogger } from '../../shared/application/app-logger.js';
import type { ScheduledTaskLookup, Scheduler, ScheduleTask } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { ZendeskImportRunRepository } from '../domain/zendesk-import-run.repository.js';
import { IMPORT_REASON } from './import-historical-ticket.js';
import type { ZendeskImportItemCleanup } from './ports/zendesk-import-item.repository.js';
import type { ZendeskImportRunReader } from './ports/zendesk-import-run.reader.js';
import { zendeskImportRunTaskKeyOf, zendeskImportRunTaskOf } from './zendesk-import-run-task.js';

/**
 * The sweep of a run nobody drives any more (ADR-0079 §4): one per run while it is active, its payload the run's id. One per run, not per organization: a sweep
 * of the organization that ended as idle while a new run was being queued (the key still held, so nothing was scheduled) left that run unwatched.
 */
export const ZENDESK_IMPORT_SWEEP_TASK = 'ticketing.zendesk-import-sweep';
/** How often the sweep looks at the active run of the organization. */
export const ZENDESK_IMPORT_SWEEP_EVERY_MS = 10 * 60_000;
/**
 * A run that made no progress for this long is abandoned. Longer than the longest pause of a batch for Zendesk (`ZENDESK_PAUSE_LIMIT_MS`, 2 h: the batch
 * itself fails the run then) and than any wait of the command in the foreground, so a run that still progresses is never taken for an abandoned one.
 */
export const ZENDESK_IMPORT_STALE_AFTER_MS = 3 * 3_600_000;

/** The daily deletion of the items of old runs (ADR-0079 §7, «Preguntas abiertas» 1). Its payload is empty. */
export const ZENDESK_IMPORT_CLEANUP_TASK = 'ticketing.zendesk-import-cleanup';
/** The items of a run finished this long ago are deleted; the run and its counters stay. */
export const ZENDESK_IMPORT_ITEM_RETENTION_MS = 90 * 24 * 3_600_000;
export const ZENDESK_IMPORT_CLEANUP_EVERY_MS = 24 * 3_600_000;
/** Items deleted per run of the cleanup before it lets another task run (it is rescheduled at once when there are more). */
export const ZENDESK_IMPORT_CLEANUP_BATCH = 500;

export interface ZendeskImportSweepTaskPayload {
  readonly runId: string;
}

/** The sweep of `runId`, due after one interval: one at a time per run (dedupe key). Scheduled in the unit of work that queues the run. */
export const zendeskImportSweepTaskOf = (runId: string, now: Date): ScheduleTask => ({
  type: ZENDESK_IMPORT_SWEEP_TASK,
  payload: { runId } satisfies ZendeskImportSweepTaskPayload,
  runAt: new Date(now.getTime() + ZENDESK_IMPORT_SWEEP_EVERY_MS),
  dedupeKey: `${ZENDESK_IMPORT_SWEEP_TASK}:${runId}`,
});

/** The daily cleanup of the organization: one at a time (dedupe key). Scheduled with every run that is queued; it reschedules itself while items are left. */
export const zendeskImportCleanupTaskOf = (now: Date): ScheduleTask => ({
  type: ZENDESK_IMPORT_CLEANUP_TASK,
  payload: {},
  runAt: new Date(now.getTime() + ZENDESK_IMPORT_CLEANUP_EVERY_MS),
  dedupeKey: ZENDESK_IMPORT_CLEANUP_TASK,
});

/** What a sweep found: its run ended or is gone (the sweep stops), or it is still active and watched again at `next`. */
export type ZendeskImportSweepOutcome = { readonly kind: 'IDLE' } | { readonly kind: 'WATCHING'; readonly next: Date };

export interface SweepZendeskImportRunsDeps {
  readonly runs: ZendeskImportRunRepository;
  readonly scheduler: Scheduler;
  readonly tasks: ScheduledTaskLookup;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  readonly logger: AppLogger;
}

/**
 * ADR-0079 §4: the run of the sweep keeps moving or ends.
 * - A run whose task is pending (also one waiting for its turn while another organization's import holds the per-type cap) or held under a live lease is
 *   left alone, however long it made no progress: someone will drive it.
 * - A run of the panel without such a task (the runner died on its last attempt, its task failed or is gone) gets its batch scheduled again, while it made
 *   progress within `ZENDESK_IMPORT_STALE_AFTER_MS` (the dedupe key changes nothing while a task still holds it). Batches that keep dying without moving it
 *   are bounded: past that window (that many sweeps in a row) it fails as `ABANDONED` instead of getting a new batch for ever.
 * - A run of the command never gets a task (it is driven in the foreground), so only its progress counts: after `ZENDESK_IMPORT_STALE_AFTER_MS` without
 *   any, it fails as `ABANDONED` (the command killed hard, or left active because even its failure was refused).
 * - A batch that moves the run between the sweep's read and its `ABANDONED` write wins: the stale write changes nothing and the sweep looks again later.
 */
export class SweepZendeskImportRuns {
  constructor(private readonly deps: SweepZendeskImportRunsDeps) {}

  async execute(input: { readonly tenantId: TenantId; readonly runId: string }): Promise<ZendeskImportSweepOutcome> {
    const actor: ActorRef = { type: 'SYSTEM', tenantId: input.tenantId, reason: IMPORT_REASON };
    const ctx = this.deps.contexts.create({ actor });
    const found = await this.deps.runs.findById(input.runId);
    if (found.isNone() || !found.unwrap().isActive) return { kind: 'IDLE' };
    const run = found.unwrap();
    const watching: ZendeskImportSweepOutcome = { kind: 'WATCHING', next: new Date(ctx.now.getTime() + ZENDESK_IMPORT_SWEEP_EVERY_MS) };

    if (await this.deps.tasks.isHeld(zendeskImportRunTaskKeyOf(run.id))) return watching;

    const stale = ctx.now.getTime() - run.lastProgressAt.getTime() >= ZENDESK_IMPORT_STALE_AFTER_MS;
    if (run.startedBy.kind === 'AGENT' && !stale) {
      const scheduled = await this.deps.scheduler.schedule(zendeskImportRunTaskOf(run.id, ctx.now));
      if (scheduled.created) this.deps.logger.info('zendesk_import_run_rescheduled', { runId: run.id });
      return watching;
    }

    if (!stale) return watching;
    const failed = run.fail('ABANDONED', ctx);
    if (failed.isErr()) return watching;
    const saved = await this.deps.unitOfWork.run(() => this.deps.runs.save(run));
    if (saved.isErr()) return watching; // a batch moved it meanwhile: look again later
    this.deps.logger.info('zendesk_import_run_abandoned', { runId: run.id });
    return { kind: 'IDLE' };
  }
}

export interface CleanUpZendeskImportItemsDeps {
  readonly runReader: Pick<ZendeskImportRunReader, 'finishedBefore'>;
  readonly items: ZendeskImportItemCleanup;
  readonly clock: Clock;
  readonly batch?: number;
}

/** How a cleanup went: the items it deleted, whether it stopped at its batch (more may be due), and whether the organization has items left at all. */
export interface ZendeskImportCleanupOutcome {
  readonly deleted: number;
  readonly more: boolean;
  readonly itemsLeft: boolean;
}

/** ADR-0079 §7: deletes the items of the runs that finished more than 90 days ago, a batch at a time. The runs and their counters stay. */
export class CleanUpZendeskImportItems {
  private readonly batch: number;

  constructor(private readonly deps: CleanUpZendeskImportItemsDeps) {
    this.batch = deps.batch ?? ZENDESK_IMPORT_CLEANUP_BATCH;
  }

  async execute(): Promise<ZendeskImportCleanupOutcome> {
    const cutoff = new Date(this.deps.clock.now().getTime() - ZENDESK_IMPORT_ITEM_RETENTION_MS);
    const runIds = await this.deps.runReader.finishedBefore(cutoff);
    const deleted = runIds.length === 0 ? 0 : await this.deps.items.deleteOfRuns(runIds, this.batch);
    return { deleted, more: deleted >= this.batch, itemsLeft: await this.deps.items.any() };
  }
}
