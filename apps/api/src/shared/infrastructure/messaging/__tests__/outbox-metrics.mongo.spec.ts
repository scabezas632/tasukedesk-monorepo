import mongoose from 'mongoose';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeMetrics } from '../../../../../test/fakes/fake-metrics.js';
import { ManualTimeLimit } from '../../../../../test/fakes/manual-time-limit.js';
import { FreezableTcpProxy } from '../../../../../test/support/freezable-tcp-proxy.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OutboxSchema, OutboxStatus } from '../../persistence/outbox.schema.js';
import type { OutboxDoc } from '../../persistence/outbox.schema.js';
import { singleOutbox } from '../in-process-event-dispatcher.js';
import type { OutboxLocations } from '../in-process-event-dispatcher.js';
import { GAUGE_QUERY_MAX_MS } from '../../../application/metrics.js';
import type { TimeLimit } from '../../../application/metrics.js';
import { MongoOutboxGauges } from '../outbox-gauges.js';
import { OUTBOX_FAILED_EVENTS, OUTBOX_OLDEST_DUE_AGE, OUTBOX_PENDING_EVENTS, registerOutboxGauges } from '../outbox.metrics.js';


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

  const metricsOver = (locations: OutboxLocations = singleOutbox(outbox), logger = new FakeAppLogger(), timeLimit?: TimeLimit) => {
    const metrics = new FakeMetrics();
    registerOutboxGauges(metrics, new MongoOutboxGauges(locations, clock, logger, timeLimit), clock);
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
      const time = new ManualTimeLimit();
      await rows({ status: OutboxStatus.PENDING, dueInMs: -30_000 }, { status: OutboxStatus.FAILED, dueInMs: -30_000 });
      const logger = new FakeAppLogger();
      const metrics = metricsOver(locations(['refusing', 'healthy', 'stuck']), logger, time.limit);

      const pending = metrics.read(OUTBOX_PENDING_EVENTS);
      await time.expireWhenOnly(1);
      expect(await pending).toEqual([{ value: 1, labels: {} }]);
      expect(await metrics.read(OUTBOX_OLDEST_DUE_AGE)).toEqual([{ value: 30, labels: {} }]);
      expect(await metrics.read(OUTBOX_FAILED_EVENTS)).toEqual([{ value: 1, labels: {} }]);
      expect(logger.warnings).toEqual([
        { event: 'metrics_gauge_location_failed', fields: { gauge: 'outbox', error: 'Error', errorCode: 'ECONNREFUSED' } },
        { event: 'metrics_gauge_location_failed', fields: { gauge: 'outbox', error: 'GaugeReadTimeoutError' } },
      ]);
      expect(JSON.stringify(logger.warnings)).not.toContain('example.test');
    });

    // F-MET1: `maxTimeMS` bounds the database's work, not a socket that stops answering; a read that never settles would keep its location out of every
    // later scrape. The client's own limit (`timeoutMS`) settles it.
    it('settles a read on a connection that stops answering within the limit of a gauge query, so the location is read again later', async () => {
      const { hostname: host, port } = new URL(db.uri.replace('mongodb://', 'http://').split(',')[0] ?? '');
      const proxy = new FreezableTcpProxy({ host, port: Number(port) });
      const proxied = await mongoose.createConnection(`mongodb://127.0.0.1:${String(await proxy.start())}/${db.dbName}?directConnection=true`, { serverSelectionTimeoutMS: 1000 }).asPromise();
      try {
        const stuck = proxied.model<OutboxDoc>('Outbox', OutboxSchema);
        await stuck.countDocuments({}).exec(); // the pool has a connection
        proxy.freeze();
        const metrics = metricsOver(singleOutbox(stuck), new FakeAppLogger(), new ManualTimeLimit().limit);

        const started = Date.now();
        await expect(metrics.read(OUTBOX_PENDING_EVENTS)).rejects.toBeInstanceOf(Error);
        expect(Date.now() - started).toBeLessThan(GAUGE_QUERY_MAX_MS + 1500);
      } finally {
        proxy.stop(); // its client gives up ending its sessions after a second of server selection
        await proxied.close(true).catch(() => undefined);
      }
    }, 15_000);

    // Zeros would read as "all delivered": a gauge with no location read is dropped from the scrape (its read fails) and the next scrape tries again.
    it('fails the read when no location could be read, and reads again on the next scrape', async () => {
      const metrics = metricsOver(locations(['refusing']));
      await expect(metrics.read(OUTBOX_PENDING_EVENTS)).rejects.toMatchObject({ code: 'ECONNREFUSED' });
      await expect(metrics.read(OUTBOX_PENDING_EVENTS)).rejects.toMatchObject({ code: 'ECONNREFUSED' });
    });
  });
});
