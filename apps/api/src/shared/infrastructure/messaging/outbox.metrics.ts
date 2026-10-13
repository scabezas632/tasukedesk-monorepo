import { cachedRead, gauge, GAUGE_CACHE_MS } from '../../application/metrics.js';
import type { Metrics } from '../../application/metrics.js';
import type { Clock } from '../../kernel/clock.js';
import type { OutboxSnapshot } from './outbox-gauges.js';

export const OUTBOX_PENDING_EVENTS = gauge('tasuke_outbox_pending_events', 'Domain events in the outbox not delivered to their handlers yet.', {});
export const OUTBOX_OLDEST_DUE_AGE = gauge('tasuke_outbox_oldest_due_event_age_seconds', 'How long the oldest due outbox event has waited for the dispatcher (0 when none waits).', {});
export const OUTBOX_FAILED_EVENTS = gauge('tasuke_outbox_failed_events', 'Domain events the dispatcher gave up on, kept for an operator.', {});

/** The three gauges over one snapshot of the outbox, read at most once per `GAUGE_CACHE_MS`. */
export function registerOutboxGauges(metrics: Metrics, source: { read(): Promise<OutboxSnapshot> }, clock: Clock): void {
  const snapshot = cachedRead(() => source.read(), { clock, ttlMs: GAUGE_CACHE_MS });
  metrics.gauge(OUTBOX_PENDING_EVENTS, async () => [{ value: (await snapshot()).pending, labels: {} }]);
  metrics.gauge(OUTBOX_OLDEST_DUE_AGE, async () => {
    const { at, oldestDueAt } = await snapshot();
    return [{ value: oldestDueAt === null ? 0 : Math.max(0, (at.getTime() - oldestDueAt.getTime()) / 1000), labels: {} }];
  });
  metrics.gauge(OUTBOX_FAILED_EVENTS, async () => [{ value: (await snapshot()).failed, labels: {} }]);
}
