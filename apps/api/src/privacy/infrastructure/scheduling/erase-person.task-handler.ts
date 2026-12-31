import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { DEFAULT_RETRY_POLICY, TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { ERASE_PERSON_TASK } from '../../application/erasure-running.js';
import type { RunErasure } from '../../application/erasure-running.js';

/**
 * The scheduler's handler of an erasure whose time came (ADR-0191 §4). One at a time in each runner: it goes over many tickets. What fails is tried again from the step it stopped
 * at, and the last attempt tells the officers. A payload of any other shape is a task this code never schedules: it fails for good, and is never echoed.
 */
export class ErasePersonTaskHandler implements ScheduledTaskHandler {
  readonly type = ERASE_PERSON_TASK;
  readonly retry = DEFAULT_RETRY_POLICY;
  readonly concurrency = 1;

  constructor(private readonly erase: Pick<RunErasure, 'execute'>) {}

  async handle({ id, tenantId, payload, attempt }: ScheduledTaskRun): Promise<TaskOutcome> {
    const requestId = typeof payload['requestId'] === 'string' ? canonicalUuid(payload['requestId']) : undefined;
    const startsAt = typeof payload['startsAt'] === 'string' ? new Date(payload['startsAt']) : undefined;
    if (Object.keys(payload).length !== 2 || requestId === undefined || startsAt === undefined || Number.isNaN(startsAt.getTime())) {
      throw new PermanentHandlerError('An erasure task without a request and its start', 'INVALID_PAYLOAD');
    }
    await this.erase.execute({ tenantId, taskId: id, requestId, startsAt, lastAttempt: attempt >= this.retry.maxAttempts });
    return TaskOutcome.completed();
  }
}
