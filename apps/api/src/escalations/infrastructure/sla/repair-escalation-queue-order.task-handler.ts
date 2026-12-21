import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun, TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import { REPAIR_QUEUE_ORDER_TASK } from '../../application/repair-escalation-queue-order.js';
import type { RepairEscalationQueueOrder } from '../../application/repair-escalation-queue-order.js';

/** An ISO instant as `Date#toISOString` writes it (the migration that schedules the task). */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * The scheduler's handler of `escalations.repair-queue-order` (ADR-0161 §10): corrects, in the organization of the task, what a replica of the previous version left on the escalations, until the
 * instant of its payload. A payload that is not exactly `{ until }` is a task this code never schedules: it fails for good, never echoed.
 */
export class RepairEscalationQueueOrderTaskHandler implements ScheduledTaskHandler {
  readonly type = REPAIR_QUEUE_ORDER_TASK;

  constructor(private readonly repair: Pick<RepairEscalationQueueOrder, 'execute'>) {}

  handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const until = run.payload['until'];
    const valid = Object.keys(run.payload).length === 1 && typeof until === 'string' && ISO_INSTANT.test(until) && !Number.isNaN(Date.parse(until));
    if (!valid) return Promise.reject(new PermanentHandlerError('An escalation queue order repair task without its end', 'INVALID_PAYLOAD'));
    return this.repair.execute(new Date(until));
  }
}
