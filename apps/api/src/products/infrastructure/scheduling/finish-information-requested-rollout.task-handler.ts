import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { FINISH_INFORMATION_REQUESTED_ROLLOUT_TASK } from '../../application/finish-information-requested-rollout.js';
import type { FinishInformationRequestedRollout } from '../../application/finish-information-requested-rollout.js';

/**
 * The scheduler's handler of `products.finish-information-requested-rollout` (ADR-0125 §5): the post-rollout step of the INFORMATION_REQUESTED status in the
 * organization of the task (the scheduler runs it in that tenant's context), which migration 2026-11-30-001 schedules once per organization an hour after it
 * runs. A failure retries by the scheduler's policy (the step is idempotent); a payload that is not empty is a task this code never schedules: it fails for
 * good, and is never echoed.
 */
export class FinishInformationRequestedRolloutTaskHandler implements ScheduledTaskHandler {
  readonly type = FINISH_INFORMATION_REQUESTED_ROLLOUT_TASK;

  constructor(private readonly finish: Pick<FinishInformationRequestedRollout, 'execute'>) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    if (Object.keys(run.payload).length > 0) throw new PermanentHandlerError('An information-requested rollout task with a payload', 'INVALID_PAYLOAD');
    await this.finish.execute();
    return TaskOutcome.completed();
  }
}
