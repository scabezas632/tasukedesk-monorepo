import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun, TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import { EXPIRE_SIGNATURE_ATTACHMENTS_TASK } from '../../application/signature-attachment-expiry.js';
import type { ExpireSignatureAttachments } from '../../application/signature-attachment-expiry.js';

/**
 * The scheduler's handler of `products.expire-signature-attachments` (ADR-0072 §7, ADR-0087 §5): runs the purge of the detached signature files in the
 * organization of the task. A payload that is not empty is a task this code never schedules: it fails for good, and is never echoed.
 */
export class ExpireSignatureAttachmentsTaskHandler implements ScheduledTaskHandler {
  readonly type = EXPIRE_SIGNATURE_ATTACHMENTS_TASK;

  constructor(private readonly expiry: Pick<ExpireSignatureAttachments, 'execute'>) {}

  handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    if (Object.keys(run.payload).length !== 0) return Promise.reject(new PermanentHandlerError('A signature file purge task with a payload', 'INVALID_PAYLOAD'));
    return this.expiry.execute(run.tenantId);
  }
}
