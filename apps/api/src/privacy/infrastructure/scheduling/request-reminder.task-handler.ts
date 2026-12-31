import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { REQUEST_REMINDER_TASK } from '../../application/request-reminders.js';
import type { RemindOfRequest } from '../../application/request-reminders.js';
import { REMINDER_DAYS } from '../../domain/deadline.js';

/** The scheduler's handler of a reminder of a request (ADR-0191 §1). A payload of any other shape is a task this code never schedules: it fails for good, and is never echoed. */
export class RequestReminderTaskHandler implements ScheduledTaskHandler {
  readonly type = REQUEST_REMINDER_TASK;

  constructor(private readonly remind: RemindOfRequest) {}

  async handle({ id, tenantId, payload }: ScheduledTaskRun): Promise<TaskOutcome> {
    const requestId = typeof payload['requestId'] === 'string' ? canonicalUuid(payload['requestId']) : undefined;
    const { dueOn, daysLeft } = payload;
    if (Object.keys(payload).length !== 3 || requestId === undefined || typeof dueOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dueOn) || !REMINDER_DAYS.some((days) => days === daysLeft)) {
      throw new PermanentHandlerError('A reminder task without a request, its deadline and the days left', 'INVALID_PAYLOAD');
    }
    await this.remind.execute({ tenantId, taskId: id, requestId, dueOn });
    return TaskOutcome.completed();
  }
}
