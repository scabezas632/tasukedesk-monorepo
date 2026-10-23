import { assertRetryPolicy } from '../../application/scheduled-task-handler.js';
import type { ScheduledTaskHandler } from '../../application/scheduled-task-handler.js';
import { isTaskType } from '../../application/scheduler.js';

export class DuplicateTaskHandlerError extends Error {
  constructor(readonly type: string) {
    super(`A handler of scheduled task type ${type} is already registered`);
    this.name = 'DuplicateTaskHandlerError';
  }
}

export class TaskRegistrySealedError extends Error {
  constructor(readonly type: string) {
    super(`The scheduler already started: the handler of ${type} was registered too late and would miss its tasks`);
    this.name = 'TaskRegistrySealedError';
  }
}

/**
 * The handlers of the scheduled task types, one per type. Each context registers its own from its module's `onModuleInit`, before the runner starts
 * (`onApplicationBootstrap` runs after every `onModuleInit`); the runner seals it then, so a late registration fails the boot loudly instead of leaving its
 * tasks to fail as of an unknown type.
 */
export class ScheduledTaskHandlerRegistry {
  private readonly byType = new Map<string, ScheduledTaskHandler>();
  private sealed = false;

  register(handler: ScheduledTaskHandler): void {
    if (!isTaskType(handler.type)) throw new RangeError('A scheduled task type is a lowercase dotted kebab name');
    if (handler.retry !== undefined) assertRetryPolicy(handler.retry);
    if (handler.concurrency !== undefined && (!Number.isInteger(handler.concurrency) || handler.concurrency < 1)) throw new RangeError('A concurrency cap is a whole number, 1 or more');
    if (this.sealed) throw new TaskRegistrySealedError(handler.type);
    if (this.byType.has(handler.type)) throw new DuplicateTaskHandlerError(handler.type);
    this.byType.set(handler.type, handler);
  }

  /** No further registrations. Idempotent. */
  seal(): void {
    this.sealed = true;
  }

  handlerFor(type: string): ScheduledTaskHandler | undefined {
    return this.byType.get(type);
  }

  /** The cap of each type that declares one (`ScheduledTaskHandler.concurrency`). */
  concurrencyLimits(): ReadonlyMap<string, number> {
    const limits = new Map<string, number>();
    for (const [type, handler] of this.byType) if (handler.concurrency !== undefined) limits.set(type, handler.concurrency);
    return limits;
  }
}
