/** What a task carries: ids and facts only, never customer personal data or message bodies (golden rule 7). It is stored as given and never logged. */
export type TaskPayload = Readonly<Record<string, unknown>>;

/** What a task carries: a plain object, which the store keeps as it is. */
export const isTaskPayload = (value: unknown): value is TaskPayload => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/** `<context>.<task-in-kebab>`: lowercase dotted kebab segments, up to 100 characters. The only shape a type is stored or logged with. */
export const isTaskType = (value: unknown): value is string => typeof value === 'string' && value.length <= 100 && /^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)+$/.test(value);

export interface ScheduleTask {
  /** The handler that runs it (`<context>.<task-in-kebab>`, e.g. `ticketing.deliver-reply`). */
  readonly type: string;
  readonly payload: TaskPayload;
  /** When it is due; the runner starts it within a poll interval after that. */
  readonly runAt: Date;
  /**
   * At most one task with this key is pending or running in the tenant (one poller per mailbox, one delivery per message). Scheduling again while one is
   * there changes nothing and answers that one. A key is free again once its task completes, fails or is cancelled.
   */
  readonly dedupeKey?: string;
  /** Work that must happen in order (the updates of one Slack thread): see `TaskSequence`. */
  readonly sequence?: TaskSequence;
}

/**
 * The tasks of one sequence in the tenant run one at a time, in the order of their `position` (compared as text, so a caller pads numbers or uses
 * time-ordered ids such as UUIDv7): a task is not run while a task of its sequence with a smaller position is pending or running, whatever their `runAt`.
 * One that failed for good, completed or was cancelled no longer holds the next back. Tasks of different sequences still run side by side.
 */
export interface TaskSequence {
  readonly key: string;
  readonly position: string;
}

export interface ScheduledTaskRef {
  readonly id: string;
  /** False when a task with the same dedupe key was already pending or running: `id` is that one's. */
  readonly created: boolean;
}

/**
 * Application port of the scheduler (ADR-0006): one-shot work in the future, in the tenant of the work in progress (ADR-0030). Called inside a unit of work,
 * it joins that transaction, so a task commits or rolls back with the change that needs it (a reply and its delivery). Implemented over `scheduled_tasks`.
 */
export interface Scheduler {
  schedule(task: ScheduleTask): Promise<ScheduledTaskRef>;
  /** Cancels a pending task of the tenant. False when it is not pending: unknown, already running, or finished. */
  cancel(id: string): Promise<boolean>;
  /** Cancels the pending task of the tenant that holds `dedupeKey`. False when none is pending under it (also when it is running). */
  cancelByKey(dedupeKey: string): Promise<boolean>;
}

/**
 * Whether the work under a dedupe key is still going to happen, for a sweep that must tell work waiting for its turn from work nobody drives any more.
 * Implemented by the same adapter as `Scheduler`.
 */
export interface ScheduledTaskLookup {
  /**
   * True while a task of the tenant holds `dedupeKey` and will run: pending (due or not, also when it waits for capacity), or running under a live lease.
   * False when none does, or when the runner of the one running died (its lease expired: the task is claimable again).
   */
  isHeld(dedupeKey: string): Promise<boolean>;
}
