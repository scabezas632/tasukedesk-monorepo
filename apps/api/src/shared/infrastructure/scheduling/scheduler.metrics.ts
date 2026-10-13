import { cachedRead, counter, gauge, GAUGE_CACHE_MS, histogram } from '../../application/metrics.js';
import type { Metrics } from '../../application/metrics.js';
import type { Clock } from '../../kernel/clock.js';
import type { SchedulerSnapshot } from './scheduler-gauges.js';

const TYPE = { type: { shape: 'task-type' } } as const;

/** What the runner recorded after a run (`TaskOutcome`, plus `FAILED` for a task given up). A pause because the directory could not answer is `DEFERRED`. */
export const SCHEDULER_RUN_OUTCOMES = ['COMPLETED', 'RESCHEDULED', 'DEFERRED', 'RETRY', 'FAILED'] as const;
export type SchedulerRunOutcome = (typeof SCHEDULER_RUN_OUTCOMES)[number];

export const SCHEDULER_RUNS = counter('tasuke_scheduler_task_runs_total', 'Scheduled task runs by task type and recorded outcome.', {
  ...TYPE,
  outcome: { oneOf: SCHEDULER_RUN_OUTCOMES },
});
export const SCHEDULER_RUN_DURATION = histogram('tasuke_scheduler_task_run_duration_seconds', 'Time a scheduled task handler took to run, by task type.', TYPE, [
  0.01, 0.05, 0.1, 0.5, 1, 2.5, 5, 10, 30, 60,
]);
export const SCHEDULER_LEASE_LOST = counter(
  'tasuke_scheduler_lease_lost_total',
  'Runs whose outcome was not recorded because another runner had taken the task (the lease expired mid-run).',
  TYPE,
);
export const SCHEDULER_DUE_TASKS = gauge('tasuke_scheduler_due_tasks', 'Pending tasks already due and waiting for a runner, by task type.', TYPE);
export const SCHEDULER_OLDEST_DUE_AGE = gauge('tasuke_scheduler_oldest_due_task_age_seconds', 'How long the oldest due task has waited for a runner, by task type.', TYPE);
export const SCHEDULER_FAILED_TASKS = gauge('tasuke_scheduler_failed_tasks', 'Tasks given up (FAILED) and kept until someone acts, by task type.', TYPE);

/** The three gauges over one snapshot of `scheduled_tasks`, read at most once per `GAUGE_CACHE_MS`. */
export function registerSchedulerGauges(metrics: Metrics, source: { read(): Promise<SchedulerSnapshot> }, clock: Clock): void {
  const snapshot = cachedRead(() => source.read(), { clock, ttlMs: GAUGE_CACHE_MS });
  metrics.gauge(SCHEDULER_DUE_TASKS, async () => (await snapshot()).due.map(({ type, due }) => ({ value: due, labels: { type } })));
  metrics.gauge(SCHEDULER_OLDEST_DUE_AGE, async () => {
    const { at, due } = await snapshot();
    return due.map(({ type, oldestRunAt }) => ({ value: Math.max(0, (at.getTime() - oldestRunAt.getTime()) / 1000), labels: { type } }));
  });
  metrics.gauge(SCHEDULER_FAILED_TASKS, async () => (await snapshot()).failed.map(({ type, failed }) => ({ value: failed, labels: { type } })));
}
