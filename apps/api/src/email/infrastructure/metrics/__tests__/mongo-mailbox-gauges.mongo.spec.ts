import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeMetrics } from '../../../../../test/fakes/fake-metrics.js';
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
    registerMailboxGauges(metrics, new MongoMailboxGauges(() => Promise.resolve([model, model])), clock);

    expect(await metrics.read(SUPPORT_MAILBOXES)).toEqual([
      { value: 0, labels: { status: 'NOT_CONNECTED' } },
      { value: 4, labels: { status: 'CONNECTED' } },
      { value: 2, labels: { status: 'DISCONNECTED' } },
    ]);
  });
});
