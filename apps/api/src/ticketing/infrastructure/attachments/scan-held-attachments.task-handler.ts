import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { DEFAULT_RETRY_POLICY } from '../../../shared/application/scheduled-task-handler.js';
import type { RetryPolicy, ScheduledTaskHandler, ScheduledTaskRun, TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import { SCAN_HELD_ATTACHMENTS_TASK } from '../../application/scan-held-attachments.js';
import type { ScanHeldAttachments } from '../../application/scan-held-attachments.js';

/**
 * The scheduler's handler of `ticketing.scan-held-attachments` (ADR-0193 §3): scans the held files in the organization of the task, one run at a time in a
 * runner, since each file is read whole. A payload that is not empty is a task this code never schedules: it fails for good, and is never echoed.
 */
export class ScanHeldAttachmentsTaskHandler implements ScheduledTaskHandler {
  readonly type = SCAN_HELD_ATTACHMENTS_TASK;
  readonly concurrency = 1;
  /** Never gives up: with the task gone, the files it left held would stay blocked until another one was held. */
  readonly retry: RetryPolicy = { ...DEFAULT_RETRY_POLICY, maxAttempts: Number.MAX_SAFE_INTEGER };

  constructor(private readonly held: ScanHeldAttachments) {}

  handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    if (Object.keys(run.payload).length !== 0) return Promise.reject(new PermanentHandlerError('A held-files scan task with a payload', 'INVALID_PAYLOAD'));
    return this.held.execute(run.tenantId, run.deferredSince);
  }
}
