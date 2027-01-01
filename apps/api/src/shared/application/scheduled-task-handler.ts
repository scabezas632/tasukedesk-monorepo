import type { TenantId } from '../kernel/tenant-id.js';
import type { TaskPayload } from './scheduler.js';

/**
 * How a task type retries a failed run (ADR-0006): at most `maxAttempts` runs in all, the first included, and after the n-th failed run a wait of
 * `delaysMs[n - 1]` (the last delay repeats when the list is shorter; an empty list retries at once). A run that only paused (`DEFERRED`) is no attempt.
 */
export interface RetryPolicy {
  readonly maxAttempts: number;
  readonly delaysMs: readonly number[];
}

/** Four attempts, 1, 5 and 15 minutes apart: the transient-failure policy of ADR-0048 §9, and the one of a type that declares none. */
export const DEFAULT_RETRY_POLICY: RetryPolicy = { maxAttempts: 4, delaysMs: [60_000, 300_000, 900_000] };

/** A bug in a handler's declaration, never input: a policy that allows no run or waits a negative or endless time. */
export function assertRetryPolicy(policy: RetryPolicy): void {
  if (!Number.isInteger(policy.maxAttempts) || policy.maxAttempts < 1) throw new RangeError('A retry policy allows at least one attempt, a whole number');
  if (policy.delaysMs.some((delay) => !Number.isFinite(delay) || delay < 0)) throw new RangeError('A retry delay is a finite number of milliseconds, zero or more');
}

export type RetryDecision = { readonly kind: 'RETRY'; readonly runAt: Date } | { readonly kind: 'GIVE_UP' };

/**
 * What follows the failed run number `attempts` (1-based): another run at `requestedAt` (a provider's Retry-After) or after the policy's delay, or none
 * when that run was the last one allowed.
 */
export function decideRetry(policy: RetryPolicy, attempts: number, now: Date, requestedAt?: Date): RetryDecision {
  if (attempts >= policy.maxAttempts) return { kind: 'GIVE_UP' };
  if (requestedAt !== undefined) return { kind: 'RETRY', runAt: requestedAt };
  const delays = policy.delaysMs;
  const delay = delays.length === 0 ? 0 : (delays[Math.min(attempts, delays.length) - 1] ?? 0);
  return { kind: 'RETRY', runAt: new Date(now.getTime() + delay) };
}

/**
 * What a handler answers about the run it just made:
 * - `COMPLETED`: done for good.
 * - `RESCHEDULED`: done, run again at `runAt` (a recurring task, such as the poller of one mailbox); its attempts start over and it keeps its dedupe key.
 *   `payload` replaces the one it had: what a run leaves begun for the next one, written down with the outcome. Without it the payload stays.
 * - `DEFERRED`: nothing could be done, run again at `until` WITHOUT spending an attempt (a disconnected mailbox pauses instead of burning its retries).
 * - `RETRY`: this run failed; run again at `at`, or after the type's policy delay, while attempts remain. Throwing does the same, and throwing a
 *   `PermanentHandlerError` fails the task at once.
 */
export type TaskOutcome =
  | { readonly kind: 'COMPLETED' }
  | { readonly kind: 'RESCHEDULED'; readonly runAt: Date; readonly payload?: TaskPayload }
  | { readonly kind: 'DEFERRED'; readonly until: Date }
  | { readonly kind: 'RETRY'; readonly at?: Date };

export const TaskOutcome = {
  completed: (): TaskOutcome => ({ kind: 'COMPLETED' }),
  rescheduled: (runAt: Date, payload?: TaskPayload): TaskOutcome => ({ kind: 'RESCHEDULED', runAt, ...(payload === undefined ? {} : { payload }) }),
  deferred: (until: Date): TaskOutcome => ({ kind: 'DEFERRED', until }),
  retry: (at?: Date): TaskOutcome => (at === undefined ? { kind: 'RETRY' } : { kind: 'RETRY', at }),
} as const;

/** One run of a task, as its handler sees it. The handler runs inside the task's tenant (ADR-0030); `tenantId` is the same one, for its commands. */
export interface ScheduledTaskRun<P extends TaskPayload = TaskPayload> {
  readonly id: string;
  readonly type: string;
  readonly tenantId: TenantId;
  readonly payload: P;
  /** This run's number, 1-based: the runs that failed before it, plus one. */
  readonly attempt: number;
  /** When the task was due. */
  readonly runAt: Date;
  /**
   * When the task began pausing, if the runs before this one in a row all answered `DEFERRED`: the start of a wait the handler bounds itself (a Slack post
   * waiting for the earlier updates of its thread). Absent for a task that did not pause last time; any other outcome ends the streak.
   */
  readonly deferredSince?: Date;
}

/**
 * The work of one task type. A module registers it in the scheduler's registry from its `onModuleInit`, before the runner starts. Delivery is at least once
 * (a worker that dies mid-run leaves its lease to expire and the task runs again), so a handler is idempotent.
 */
export interface ScheduledTaskHandler<P extends TaskPayload = TaskPayload> {
  readonly type: string;
  /** Omitted: `DEFAULT_RETRY_POLICY`. */
  readonly retry?: RetryPolicy;
  /**
   * At most this many runs of this type at once in one runner (a whole number, 1 or more), whatever its `concurrency`: long batched work of one type (the
   * Zendesk import, ADR-0079 §9) never takes every lane. Omitted: only the runner's own limit.
   */
  readonly concurrency?: number;
  handle(run: ScheduledTaskRun<P>): Promise<TaskOutcome>;
}
