import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { ZENDESK_IMPORT_RUN_CONCURRENCY, ZENDESK_IMPORT_RUN_RETRY_POLICY, ZENDESK_IMPORT_RUN_TASK } from '../../application/zendesk-import-run-task.js';
import type { ZendeskImportRunBatch } from './zendesk-import-run.batch.js';

/**
 * The scheduler's handler of `ticketing.zendesk-import-run` (ADR-0079 §4, §9): one batch of the run named by its payload, with a cap of its own of one
 * run per process. A fault goes to the retry policy; on the last attempt the run is failed (`RETRIES_EXHAUSTED`) so it never stays active with no task. A
 * payload that is not exactly `{ runId }` is a task this code never schedules: it fails for good, never echoed.
 */
export class ZendeskImportRunTaskHandler implements ScheduledTaskHandler {
  readonly type = ZENDESK_IMPORT_RUN_TASK;
  readonly retry = ZENDESK_IMPORT_RUN_RETRY_POLICY;
  readonly concurrency = ZENDESK_IMPORT_RUN_CONCURRENCY;

  constructor(private readonly batch: Pick<ZendeskImportRunBatch, 'advance' | 'giveUp'>) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const keys = Object.keys(run.payload);
    const runId = typeof run.payload['runId'] === 'string' ? canonicalUuid(run.payload['runId']) : undefined;
    if (keys.length !== 1 || runId === undefined) throw new PermanentHandlerError('A Zendesk import task without a run id', 'INVALID_PAYLOAD');
    try {
      return await this.batch.advance({ runId, tenantId: run.tenantId, ...(run.deferredSince === undefined ? {} : { deferredSince: run.deferredSince }) });
    } catch (error) {
      if (run.attempt < ZENDESK_IMPORT_RUN_RETRY_POLICY.maxAttempts) throw error;
      try {
        await this.batch.giveUp({ runId, tenantId: run.tenantId });
      } catch {
        throw error; // the store is still down: the runner records the first fault and fails the task
      }
      return TaskOutcome.completed();
    }
  }
}
