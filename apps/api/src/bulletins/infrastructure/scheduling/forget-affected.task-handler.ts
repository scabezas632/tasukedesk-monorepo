import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { RetryPolicy, ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { FORGET_AFFECTED_TASK } from '../../application/affected-customers.js';
import type { ForgetAffected } from '../../application/affected-customers.js';

const [MINUTE, HOUR] = [60_000, 3_600_000];

/**
 * The scheduler's handler of the day an incident forgets who said «Me pasa lo mismo» (ADR-0173 §10). It never gives up, unlike the default, and tries once a day in the end: nothing
 * else would erase them. A payload of any other shape is a task this code never schedules: it fails for good, and is never echoed.
 */
export class ForgetAffectedTaskHandler implements ScheduledTaskHandler {
  readonly type = FORGET_AFFECTED_TASK;
  readonly retry: RetryPolicy = { maxAttempts: Number.MAX_SAFE_INTEGER, delaysMs: [MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR, 6 * HOUR, 24 * HOUR] };

  constructor(private readonly forget: ForgetAffected) {}

  async handle({ payload }: ScheduledTaskRun): Promise<TaskOutcome> {
    const bulletinId = typeof payload['bulletinId'] === 'string' ? canonicalUuid(payload['bulletinId']) : undefined;
    if (Object.keys(payload).length !== 1 || bulletinId === undefined) throw new PermanentHandlerError('A task to forget who an incident happened to without its bulletin', 'INVALID_PAYLOAD');
    const forgotten = await this.forget.execute({ bulletinId });
    if (forgotten.isErr()) return TaskOutcome.retry();
    const day = forgotten.unwrap();
    return day === null ? TaskOutcome.completed() : TaskOutcome.deferred(day);
  }
}
