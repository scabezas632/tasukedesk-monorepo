import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { ZENDESK_IMPORT_CLEANUP_EVERY_MS, ZENDESK_IMPORT_CLEANUP_TASK, ZENDESK_IMPORT_SWEEP_TASK } from '../../application/zendesk-import-housekeeping.js';
import type { CleanUpZendeskImportItems, SweepZendeskImportRuns } from '../../application/zendesk-import-housekeeping.js';

const refuseAPayload = (run: ScheduledTaskRun, what: string): void => {
  if (Object.keys(run.payload).length !== 0) throw new PermanentHandlerError(`A ${what} task with a payload`, 'INVALID_PAYLOAD');
};

/**
 * The scheduler's handler of `ticketing.zendesk-import-sweep` (ADR-0079 §4): sweeps the run of its payload in the organization of the task, and comes back
 * while that run is active. A payload that is not exactly `{ runId }` is a task this code never schedules: it fails for good, never echoed.
 */
export class ZendeskImportSweepTaskHandler implements ScheduledTaskHandler {
  readonly type = ZENDESK_IMPORT_SWEEP_TASK;

  constructor(private readonly sweep: Pick<SweepZendeskImportRuns, 'execute'>) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const runId = typeof run.payload['runId'] === 'string' ? canonicalUuid(run.payload['runId']) : undefined;
    if (Object.keys(run.payload).length !== 1 || runId === undefined) throw new PermanentHandlerError('A Zendesk import sweep task without a run id', 'INVALID_PAYLOAD');
    const outcome = await this.sweep.execute({ tenantId: run.tenantId, runId });
    return outcome.kind === 'IDLE' ? TaskOutcome.completed() : TaskOutcome.rescheduled(outcome.next);
  }
}

/**
 * The scheduler's handler of `ticketing.zendesk-import-cleanup` (ADR-0079 §7): deletes the items of the organization's old runs; at once again while a batch
 * was full, the next day while items are left, and stops when none is left (the next queued run schedules it again).
 */
export class ZendeskImportCleanupTaskHandler implements ScheduledTaskHandler {
  readonly type = ZENDESK_IMPORT_CLEANUP_TASK;

  constructor(
    private readonly cleanUp: Pick<CleanUpZendeskImportItems, 'execute'>,
    private readonly clock: Clock,
  ) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    refuseAPayload(run, 'Zendesk import cleanup');
    const outcome = await this.cleanUp.execute();
    const now = this.clock.now();
    if (outcome.more) return TaskOutcome.rescheduled(now);
    return outcome.itemsLeft ? TaskOutcome.rescheduled(new Date(now.getTime() + ZENDESK_IMPORT_CLEANUP_EVERY_MS)) : TaskOutcome.completed();
  }
}
