import type { RetryPolicy } from '../../shared/application/scheduled-task-handler.js';
import type { ScheduleTask } from '../../shared/application/scheduler.js';

/** ADR-0079 §4: the scheduler task that advances a run of the Zendesk import one batch at a time. Its payload is the run's id: never a ticket or a credential. */
export const ZENDESK_IMPORT_RUN_TASK = 'ticketing.zendesk-import-run';

/** ADR-0079 §9: at most this many runs of the import at once in one process, so a large organization never takes the whole scheduler. */
export const ZENDESK_IMPORT_RUN_CONCURRENCY = 1;

/**
 * A batch that throws (the database went away) is tried again 30 s, 1, 5 and 15 minutes later; the last attempt that throws fails the run
 * (`RETRIES_EXHAUSTED`) instead of leaving it running with no task. A pause for Zendesk (`DEFERRED`) is no attempt.
 */
export const ZENDESK_IMPORT_RUN_RETRY_POLICY: RetryPolicy = { maxAttempts: 5, delaysMs: [30_000, 60_000, 300_000, 900_000] };

export interface ZendeskImportRunTaskPayload {
  readonly runId: string;
}

/** One task per run at a time (dedupe key): starting the same run again schedules nothing more while its task is pending or running. */
export const zendeskImportRunTaskKeyOf = (runId: string): string => `${ZENDESK_IMPORT_RUN_TASK}:${runId}`;

/** The first batch of `runId`, due at `runAt` (at once): scheduled in the unit of work that saves the queued run, so both commit or neither does. */
export const zendeskImportRunTaskOf = (runId: string, runAt: Date): ScheduleTask => ({
  type: ZENDESK_IMPORT_RUN_TASK,
  payload: { runId } satisfies ZendeskImportRunTaskPayload,
  runAt,
  dedupeKey: zendeskImportRunTaskKeyOf(runId),
});
