/** Injection tokens of the scheduler (ADR-0006; wiring only). */
/** The `Scheduler` port: a context schedules and cancels its tasks through it. */
export const SCHEDULER = Symbol('Scheduler');
/** The `ScheduledTaskLookup` port: the same adapter as `SCHEDULER`, for a sweep that asks whether the work under a key is still going to happen. */
export const SCHEDULED_TASK_LOOKUP = Symbol('ScheduledTaskLookup');
/** `ScheduledTaskHandlerRegistry`: a context registers the handler of each of its task types here from its `onModuleInit`. */
export const SCHEDULED_TASK_HANDLER_REGISTRY = Symbol('ScheduledTaskHandlerRegistry');
export const SCHEDULED_TASK_RUNNER = Symbol('ScheduledTaskRunner');
/** `SchedulerRunnerConfig`: a provider of its own so that a test can tune leases and the shutdown grace. */
export const SCHEDULER_RUNNER_CONFIG = Symbol('SchedulerRunnerConfig');
export const SCHEDULED_TASK_MODEL = Symbol('ScheduledTaskModel');
/** `MongoSchedulerGauges`, registered as the scheduler's gauges of the operational metrics (SP-14). */
export const SCHEDULER_GAUGES = Symbol('SchedulerGauges');
