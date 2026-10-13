import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeMetrics } from '../../../../../test/fakes/fake-metrics.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OutboxSchema, OutboxStatus } from '../../persistence/outbox.schema.js';
import type { OutboxDoc } from '../../persistence/outbox.schema.js';
import { singleOutbox } from '../in-process-event-dispatcher.js';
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

  const metricsOver = () => {
    const metrics = new FakeMetrics();
    registerOutboxGauges(metrics, new MongoOutboxGauges(singleOutbox(outbox), clock), clock);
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
});
