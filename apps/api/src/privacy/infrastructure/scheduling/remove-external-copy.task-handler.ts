import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { RetryPolicy, ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { REMOVE_EXTERNAL_COPY_TASK } from '../../application/external-copies-removing.js';
import type { RemoveExternalCopy } from '../../application/external-copies-removing.js';
import type { ExternalTrace } from '../../domain/external-removal.js';

const MINUTE = 60_000;
/** How many times the service is asked before a person is told. */
const TRIES = 8;
const KEYS = new Set(['removalId', 'round', 'since', 'position']);

const isPosition = (value: unknown): value is ExternalTrace =>
  typeof value === 'object' && value !== null && Object.values(value).every((one) => typeof one === 'string' || (Array.isArray(one) && one.every((each) => typeof each === 'string')));

/**
 * Removes one copy outside (ADR-0191 §7). One at a time in each runner, so that an erasure of many tickets leaves the services of Slack, Linear and Gmail to the work of the day. It is
 * tried for almost a day: a service that is down comes back, and then nobody has to do anything by hand.
 *
 * The scheduler allows more: when how the last one ended could not be written down, or its runner died, another has to say it. A copy that nobody settles would keep its request
 * open for ever.
 *
 * A run that is told to wait leaves the next one, in its payload, where it was and since when it waits: its attempts start over, and that date is what ends it.
 */
export class RemoveExternalCopyTaskHandler implements ScheduledTaskHandler {
  readonly type = REMOVE_EXTERNAL_COPY_TASK;
  readonly retry: RetryPolicy = { maxAttempts: 3 * TRIES, delaysMs: [1, 5, 15, 60, 180, 360, 720].map((minutes) => minutes * MINUTE) };
  readonly concurrency = 1;

  constructor(private readonly copies: Pick<RemoveExternalCopy, 'execute'>) {}

  async handle({ tenantId, payload, attempt, runAt }: ScheduledTaskRun): Promise<TaskOutcome> {
    const removalId = typeof payload['removalId'] === 'string' ? canonicalUuid(payload['removalId']) : undefined;
    const { round, since, position } = payload;
    const waitingSince = since === undefined ? undefined : new Date(since as string);
    const waited = (waitingSince === undefined || !Number.isNaN(waitingSince.getTime())) && (position === undefined || isPosition(position));
    if (Object.keys(payload).some((key) => !KEYS.has(key)) || removalId === undefined || typeof round !== 'number' || !Number.isInteger(round) || !waited) {
      throw new PermanentHandlerError('A task to remove a copy without which one and its round', 'INVALID_PAYLOAD');
    }
    const next = await this.copies.execute({ tenantId, removalId, round, lastAttempt: attempt >= TRIES, waitingSince, position });
    if (next === undefined) return TaskOutcome.completed();
    return TaskOutcome.rescheduled(next.at, { removalId, round, since: (waitingSince ?? runAt).toISOString(), ...(next.position === undefined ? {} : { position: next.position }) });
  }
}
