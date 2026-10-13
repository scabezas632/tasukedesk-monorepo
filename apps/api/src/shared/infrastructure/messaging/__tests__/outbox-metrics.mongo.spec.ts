import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeMetrics } from '../../../../../test/fakes/fake-metrics.js';
import { GAUGE_LOCATION_MAX_MS } from '../../../application/metrics.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OutboxSchema, OutboxStatus } from '../../persistence/outbox.schema.js';
import type { OutboxDoc } from '../../persistence/outbox.schema.js';
import { singleOutbox } from '../in-process-event-dispatcher.js';
import type { OutboxLocations } from '../in-process-event-dispatcher.js';
import { MongoOutboxGauges } from '../outbox-gauges.js';
import { OUTBOX_FAILED_EVENTS, OUTBOX_OLDEST_DUE_AGE, OUTBOX_PENDING_EVENTS, registerOutboxGauges } from '../outbox.metrics.js';


/**
 * The healthy location reads a real database, which takes real time: the fake clock may only jump once its read settled, or its own time limit would fire too.
 * The cached read holds one timer, and each location's read one until it settles: two are left when only the stuck location still runs (one before the
 * locations are read, four while they all run). `vi.waitFor` polls on the real timers.
 */
const onlyTheStuckLocationLeft = () =>
  vi.waitFor(() => {
    expect(vi.getTimerCount()).toBe(2);
  });

describe('outbox gauges (SP-14): what the dispatcher has not delivered yet', () => {
  let db: TestDatabase;
  let outbox: Model<OutboxDoc>;
  const clock = new FakeClock(TTL_SAFE_EPOCH);

  beforeAll(async () => {
    db = await openTestDatabase();
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await outbox.init();
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await outbox.deleteMany({});
    clock.advance({ minutes: 10 });
  });

  /** Only the fields the gauges read: the status and when the next attempt is due. */
  const rows = (...docs: Array<{ status: string; dueInMs: number }>) =>
    db.connection.collection('outbox').insertMany(docs.map(({ status, dueInMs }) => ({ status, nextAttemptAt: new Date(clock.now().getTime() + dueInMs) })));

  const metricsOver = (locations: OutboxLocations = singleOutbox(outbox), logger = new FakeAppLogger()) => {
    const metrics = new FakeMetrics();
    registerOutboxGauges(metrics, new MongoOutboxGauges(locations, clock, logger), clock);
    return metrics;
  };

  it('reports the pending events, how long the oldest due one has waited, and the failed ones', async () => {
    await rows(
      { status: OutboxStatus.PENDING, dueInMs: -45_000 },
      { status: OutboxStatus.PENDING, dueInMs: -5000 },
      { status: OutboxStatus.PENDING, dueInMs: 60_000 }, // backing off: pending, not due yet
      { status: OutboxStatus.CLAIMED, dueInMs: -90_000 },
      { status: OutboxStatus.PUBLISHED, dueInMs: -90_000 },
      { status: OutboxStatus.FAILED, dueInMs: -90_000 },
    );
    const metrics = metricsOver();

    expect(await metrics.read(OUTBOX_PENDING_EVENTS)).toEqual([{ value: 3, labels: {} }]);
    expect(await metrics.read(OUTBOX_OLDEST_DUE_AGE)).toEqual([{ value: 45, labels: {} }]);
    expect(await metrics.read(OUTBOX_FAILED_EVENTS)).toEqual([{ value: 1, labels: {} }]);
  });

  it('reports zeros for an outbox that is up to date', async () => {
    const metrics = metricsOver();
    expect(await metrics.read(OUTBOX_PENDING_EVENTS)).toEqual([{ value: 0, labels: {} }]);
    expect(await metrics.read(OUTBOX_OLDEST_DUE_AGE)).toEqual([{ value: 0, labels: {} }]);
    expect(await metrics.read(OUTBOX_FAILED_EVENTS)).toEqual([{ value: 0, labels: {} }]);
  });

  // One unreachable database must not blind the operator to the others: each location is read on its own, and one that fails or hangs is left out.
  describe('when a tenant location cannot be read', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    /** The healthy outbox, one whose database refuses, and one whose connection never answers. */
    const locations = (keys: readonly string[]): OutboxLocations => ({
      all: () => Promise.resolve(keys),
      outboxAt: (location) => {
        if (location === 'healthy') return Promise.resolve(outbox);
        if (location === 'refusing') return Promise.reject(Object.assign(new Error('connect ECONNREFUSED jane@example.test'), { code: 'ECONNREFUSED' }));
        return new Promise<never>(() => undefined);
      },
      locationOf: () => Promise.resolve('healthy'),
    });

    it('reports what the healthy locations hold, and logs each location left out by the error class only', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      await rows({ status: OutboxStatus.PENDING, dueInMs: -30_000 }, { status: OutboxStatus.FAILED, dueInMs: -30_000 });
      const logger = new FakeAppLogger();
      const metrics = metricsOver(locations(['refusing', 'healthy', 'stuck']), logger);

      const pending = metrics.read(OUTBOX_PENDING_EVENTS);
      await onlyTheStuckLocationLeft();
      await vi.advanceTimersByTimeAsync(GAUGE_LOCATION_MAX_MS);
      expect(await pending).toEqual([{ value: 1, labels: {} }]);
      expect(await metrics.read(OUTBOX_OLDEST_DUE_AGE)).toEqual([{ value: 30, labels: {} }]);
      expect(await metrics.read(OUTBOX_FAILED_EVENTS)).toEqual([{ value: 1, labels: {} }]);
      expect(logger.warnings).toEqual([
        { event: 'metrics_gauge_location_failed', fields: { gauge: 'outbox', error: 'Error', errorCode: 'ECONNREFUSED' } },
        { event: 'metrics_gauge_location_failed', fields: { gauge: 'outbox', error: 'GaugeReadTimeoutError' } },
      ]);
      expect(JSON.stringify(logger.warnings)).not.toContain('example.test');
    });

    // Zeros would read as "all delivered": a gauge with no location read is dropped from the scrape (its read fails) and the next scrape tries again.
    it('fails the read when no location could be read, and reads again on the next scrape', async () => {
      const metrics = metricsOver(locations(['refusing']));
      await expect(metrics.read(OUTBOX_PENDING_EVENTS)).rejects.toMatchObject({ code: 'ECONNREFUSED' });
      await expect(metrics.read(OUTBOX_PENDING_EVENTS)).rejects.toMatchObject({ code: 'ECONNREFUSED' });
    });
  });
});
