import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { RUN_TIME_RULES_TASK } from '../../application/run-time-rules.js';
import type { RunTimeRules } from '../../application/run-time-rules.js';

/**
 * The scheduler's handler of `automations.run-time-rules` (ADR-0085 §4): the hourly check of one product's rules by time, in the organization of the task.
 * It runs again in an hour while the product has an enabled rule by time, and ends once it has none. A payload that is not exactly a product id is a task
 * this code never schedules: it fails for good, and is never echoed.
 */
export class RunTimeRulesTaskHandler implements ScheduledTaskHandler {
  readonly type = RUN_TIME_RULES_TASK;

  constructor(private readonly timeRules: Pick<RunTimeRules, 'execute'>) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const { productId: raw, ...rest } = run.payload;
    const productId = typeof raw === 'string' ? canonicalUuid(raw) : undefined;
    if (productId === undefined || Object.keys(rest).length > 0) throw new PermanentHandlerError('A time rules task without a product id as its only payload', 'INVALID_PAYLOAD');
    const { nextRunAt } = await this.timeRules.execute({ tenantId: run.tenantId, productId });
    return nextRunAt === null ? TaskOutcome.completed() : TaskOutcome.rescheduled(nextRunAt);
  }
}
