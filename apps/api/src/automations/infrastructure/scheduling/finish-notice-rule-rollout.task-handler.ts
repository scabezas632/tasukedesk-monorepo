import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { FINISH_NOTICE_RULE_ROLLOUT_TASK } from '../../application/finish-notice-rule-rollout.js';
import type { FinishNoticeRuleRollout } from '../../application/finish-notice-rule-rollout.js';

/**
 * The scheduler's handler of `automations.finish-notice-rule-rollout` (ADR-0085 §9): the post-rollout step of the notice rules in the organization of the
 * task, which migration 2026-10-25-004 schedules once per organization an hour after it runs. A failure, or a run in which a product failed, retries by the
 * scheduler's policy (the step is idempotent); a payload that is not empty is a task this code never schedules: it fails for good, and is never echoed.
 */
export class FinishNoticeRuleRolloutTaskHandler implements ScheduledTaskHandler {
  readonly type = FINISH_NOTICE_RULE_ROLLOUT_TASK;

  constructor(private readonly finish: Pick<FinishNoticeRuleRollout, 'execute'>) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    if (Object.keys(run.payload).length > 0) throw new PermanentHandlerError('A notice rule rollout task with a payload', 'INVALID_PAYLOAD');
    const { failed } = await this.finish.execute({ tenantId: run.tenantId });
    return failed > 0 ? TaskOutcome.retry() : TaskOutcome.completed();
  }
}
