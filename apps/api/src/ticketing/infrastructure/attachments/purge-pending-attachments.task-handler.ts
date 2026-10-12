import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun, TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import { PURGE_PENDING_ATTACHMENTS_TASK } from '../../application/pending-attachments-purge.js';
import type { PurgePendingAttachments } from '../../application/pending-attachments-purge.js';

/**
 * The scheduler's handler of `ticketing.purge-pending-attachments` (ADR-0049 §1): runs the cleanup in the organization of the task. A payload that is not
 * empty is a task this code never schedules: it fails for good, and is never echoed.
 */
export class PurgePendingAttachmentsTaskHandler implements ScheduledTaskHandler {
  readonly type = PURGE_PENDING_ATTACHMENTS_TASK;

  constructor(private readonly purge: PurgePendingAttachments) {}

  handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    if (Object.keys(run.payload).length !== 0) return Promise.reject(new PermanentHandlerError('A cleanup task with a payload', 'INVALID_PAYLOAD'));
    return this.purge.execute(run.tenantId);
  }
}
