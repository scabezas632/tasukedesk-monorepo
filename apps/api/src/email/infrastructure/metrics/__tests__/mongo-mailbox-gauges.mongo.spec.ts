import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeMetrics } from '../../../../../test/fakes/fake-metrics.js';
import { ManualTimeLimit } from '../../../../../test/fakes/manual-time-limit.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { SUPPORT_MAILBOXES } from '../../../application/email-intake.metrics.js';
import { SupportMailboxSchema } from '../../persistence/support-mailbox.schema.js';
import type { SupportMailboxDoc } from '../../persistence/support-mailbox.schema.js';
import { MongoMailboxGauges, registerMailboxGauges } from '../mongo-mailbox-gauges.js';


describe('the support mailboxes gauge (SP-14): how many are connected, and how many lost their grant', () => {
  let db: TestDatabase;
  let model: Model<SupportMailboxDoc>;
  const clock = new FakeClock(new Date('2026-10-13T10:00:00.000Z'));

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<SupportMailboxDoc>('SupportMailbox', SupportMailboxSchema);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await model.deleteMany({});
    clock.advance({ minutes: 1 });
  });

  it('counts the mailboxes of every location by status, with every status present', async () => {
    // Only the field the gauge reads: an address or a tenant never reaches it.
    await db.connection.collection('support_mailboxes').insertMany([{ status: 'CONNECTED' }, { status: 'CONNECTED' }, { status: 'DISCONNECTED' }]);
    const metrics = new FakeMetrics();
    registerMailboxGauges(metrics, new MongoMailboxGauges(() => Promise.resolve(['a', 'b']), () => Promise.resolve(model), new FakeAppLogger()), clock);

    expect(await metrics.read(SUPPORT_MAILBOXES)).toEqual([
      { value: 0, labels: { status: 'NOT_CONNECTED' } },
      { value: 4, labels: { status: 'CONNECTED' } },
      { value: 2, labels: { status: 'DISCONNECTED' } },
    ]);
  });

  describe('when a tenant location cannot be read', () => {
    /** The healthy location, one whose aggregation hits its time limit on the server, and one whose connection never answers. */
    const mailboxesAt = (location: string): Promise<Model<SupportMailboxDoc>> => {
      if (location === 'healthy') return Promise.resolve(model);
      if (location === 'slow') return Promise.reject(Object.assign(new Error('operation exceeded time limit'), { name: 'MongoServerError', code: 50 }));
      return new Promise<never>(() => undefined);
    };

    it('counts the healthy locations and logs each location left out by the error class only', async () => {
      const time = new ManualTimeLimit();
      await db.connection.collection('support_mailboxes').insertMany([{ status: 'CONNECTED' }]);
      const logger = new FakeAppLogger();
      const metrics = new FakeMetrics();
      registerMailboxGauges(metrics, new MongoMailboxGauges(() => Promise.resolve(['slow', 'healthy', 'stuck']), mailboxesAt, logger, time.limit), clock);

      const read = metrics.read(SUPPORT_MAILBOXES);
      await time.expireWhenOnly(1);
      expect(await read).toEqual([
        { value: 0, labels: { status: 'NOT_CONNECTED' } },
        { value: 1, labels: { status: 'CONNECTED' } },
        { value: 0, labels: { status: 'DISCONNECTED' } },
      ]);
      expect(logger.warnings).toEqual([
        { event: 'metrics_gauge_location_failed', fields: { gauge: 'mailboxes', error: 'MongoServerError', errorCode: 50 } },
        { event: 'metrics_gauge_location_failed', fields: { gauge: 'mailboxes', error: 'GaugeReadTimeoutError' } },
      ]);
    });

    // A gauge of only zeros would hide "disconnected > 0": when no location answers, the read fails and the scrape drops the series.
    it('fails the read when no location could be read', async () => {
      const metrics = new FakeMetrics();
      registerMailboxGauges(metrics, new MongoMailboxGauges(() => Promise.resolve(['slow']), mailboxesAt, new FakeAppLogger()), clock);
      await expect(metrics.read(SUPPORT_MAILBOXES)).rejects.toMatchObject({ code: 50 });
    });
  });
});
