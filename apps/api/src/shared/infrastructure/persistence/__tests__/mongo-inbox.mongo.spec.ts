import { Schema } from 'mongoose';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { InboxSchema } from '../inbox.schema.js';
import type { InboxDoc } from '../inbox.schema.js';
import { MongoInbox } from '../mongo-inbox.js';
import { MongoTransactionRunner } from '../mongo-transaction-runner.js';

interface EffectDoc {
  _id: string;
}

describe('MongoInbox', () => {
  let db: TestDatabase;
  let inbox: Model<InboxDoc>;
  let effects: Model<EffectDoc>;
  let mongoInbox: MongoInbox;
  // In the future of the real clock: MongoDB's TTL monitor (real time) never purges a session, used token or inbox row mid-test.
  const clock = new FakeClock(new Date('2036-01-01T00:00:00.000Z'));
  const event = { id: new FakeIdGenerator().next(), type: 'sample.created' };

  beforeAll(async () => {
    db = await openTestDatabase();
    inbox = db.connection.model<InboxDoc>('Inbox', InboxSchema);
    effects = db.connection.model<EffectDoc>('Effect', new Schema<EffectDoc>({ _id: String }, { versionKey: false }));
    await Promise.all([inbox.init(), effects.init()]);
    mongoInbox = new MongoInbox(new MongoTransactionRunner(db.connection), inbox, clock);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([inbox.deleteMany({}), effects.deleteMany({})]);
  });

  const effect = (id: string) => async () => {
    await effects.create([{ _id: id }]);
  };
  const effectCount = () => effects.countDocuments();

  it('runs the work once and records consumer:eventId', async () => {
    expect(await mongoInbox.runOnce('audit', event, effect('e1'))).toBe('processed');
    expect(await effectCount()).toBe(1);
    const row = await inbox.findById(`audit:${event.id}`).lean();
    expect(row).toMatchObject({ consumer: 'audit', eventType: 'sample.created', processedAt: clock.now() });
  });

  it('ignores a redelivery without running the work', async () => {
    await mongoInbox.runOnce('audit', event, effect('e1'));
    let ran = false;
    expect(
      await mongoInbox.runOnce('audit', event, () => {
        ran = true;
        return Promise.resolve();
      }),
    ).toBe('duplicate');
    expect(ran).toBe(false);
  });

  it('keeps consumers apart: another consumer still processes the same event', async () => {
    await mongoInbox.runOnce('audit', event, effect('e1'));
    expect(await mongoInbox.runOnce('analytics', event, effect('e2'))).toBe('processed');
    expect(await effectCount()).toBe(2);
  });

  it('leaves no inbox row and no effect when the work throws, so the retry processes the event', async () => {
    const fault = new Error('handler failed');
    await expect(
      mongoInbox.runOnce('audit', event, async () => {
        await effects.create([{ _id: 'half' }]);
        throw fault;
      }),
    ).rejects.toBe(fault);
    expect(await effectCount()).toBe(0);
    expect(await inbox.countDocuments()).toBe(0);
    expect(await mongoInbox.runOnce('audit', event, effect('e1'))).toBe('processed');
  });

  it('does not mistake a duplicate-key failure of the handler itself for an already processed event', async () => {
    await effects.create([{ _id: 'taken' }]);
    await expect(mongoInbox.runOnce('audit', event, effect('taken'))).rejects.toMatchObject({ code: 11000 });
    expect(await inbox.countDocuments()).toBe(0); // not recorded: the event is retried, not silently lost
  });

  it('produces exactly one effect when the same event is delivered concurrently', async () => {
    let calls = 0;
    const work = async () => {
      calls += 1;
      await effects.create([{ _id: `effect-${calls}` }]);
    };
    const outcomes = await Promise.all([mongoInbox.runOnce('audit', event, work), mongoInbox.runOnce('audit', event, work), mongoInbox.runOnce('audit', event, work)]);
    expect(outcomes.filter((o) => o === 'processed')).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'duplicate')).toHaveLength(2);
    expect(await effectCount()).toBe(1);
    expect(await inbox.countDocuments()).toBe(1);
  });

  it('expires old rows with a TTL index on processedAt (inbox only, never the outbox)', async () => {
    const indexes = await inbox.collection.indexes();
    expect(indexes.find((i) => i.key['processedAt'] === 1)?.expireAfterSeconds).toBe(30 * 24 * 3600);
  });
});
