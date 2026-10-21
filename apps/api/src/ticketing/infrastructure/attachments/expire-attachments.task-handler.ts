import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun, TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import { EXPIRE_ATTACHMENTS_TASK } from '../../application/attachment-expiry.js';
import type { ExpireAttachments } from '../../application/attachment-expiry.js';

/**
 * The scheduler's handler of `ticketing.expire-attachments` (ADR-0072 §7): runs the expiry in the organization of the task. A payload that is not empty is a
 * task this code never schedules: it fails for good, and is never echoed.
 */
export class ExpireAttachmentsTaskHandler implements ScheduledTaskHandler {
  readonly type = EXPIRE_ATTACHMENTS_TASK;

  constructor(private readonly expiry: ExpireAttachments) {}

  handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    if (Object.keys(run.payload).length !== 0) return Promise.reject(new PermanentHandlerError('An expiry task with a payload', 'INVALID_PAYLOAD'));
    return this.expiry.execute(run.tenantId);
  }
}
