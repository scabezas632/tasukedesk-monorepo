import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun, TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import { SWEEP_ORPHAN_AVATARS_TASK } from '../../application/agent-avatar-bytes.js';
import type { SweepOrphanAgentAvatars } from '../../application/sweep-orphan-agent-avatars.js';

/** The scheduler's handler of `identity.sweep-orphan-avatars` (ADR-0102 §9.3), in the tenant of the task. A payload is a task this code never schedules. */
export class SweepOrphanAvatarsTaskHandler implements ScheduledTaskHandler {
  readonly type = SWEEP_ORPHAN_AVATARS_TASK;

  constructor(private readonly sweep: SweepOrphanAgentAvatars) {}

  handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    if (Object.keys(run.payload).length !== 0) return Promise.reject(new PermanentHandlerError('An avatar sweep task with a payload', 'INVALID_PAYLOAD'));
    return this.sweep.execute(run.tenantId);
  }
}
