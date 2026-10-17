import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { TicketCounterSchema } from '../ticket-counter.schema.js';
import type { TicketCounterDoc } from '../ticket-counter.schema.js';
import { MongoTicketNumberSequence } from '../mongo-ticket-number-sequence.js';
import { ticketNumberSequenceContract } from './ticket-number-sequence.contract.js';
import { OTHER_TENANT_ID, inTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';

describe('MongoTicketNumberSequence', () => {
  let db: TestDatabase;
  let counters: Model<TicketCounterDoc>;
  let sequence: MongoTicketNumberSequence;

  beforeAll(async () => {
    db = await openTestDatabase();
    counters = db.connection.model<TicketCounterDoc>('TicketCounter', TicketCounterSchema);
    await counters.init();
    sequence = new MongoTicketNumberSequence(scoped(counters));
  });
  afterAll(async () => {
    await db.close();
  });

  ticketNumberSequenceContract(() => Promise.resolve({ sequence, reset: async () => void (await counters.deleteMany({})) }));

  it('keeps one document per prefix of a tenant in `counters` ({ _id: tenant:prefix, tenantId, seq }), the collection of ADR-0018', async () => {
    await counters.deleteMany({});
    await sequence.next('IBU');
    await sequence.next('IBU');
    await sequence.next('TRI');
    await inTenant(OTHER_TENANT_ID, () => sequence.next('IBU'));
    expect(await db.connection.collection('counters').find({}).sort({ _id: 1 }).toArray()).toEqual(
      [
        { _id: `${TEST_TENANT_ID}:IBU`, tenantId: toBinary(TEST_TENANT_ID), seq: 2 },
        { _id: `${TEST_TENANT_ID}:TRI`, tenantId: toBinary(TEST_TENANT_ID), seq: 1 },
        { _id: `${OTHER_TENANT_ID}:IBU`, tenantId: toBinary(OTHER_TENANT_ID), seq: 1 },
      ].sort((a, b) => (a._id < b._id ? -1 : 1)),
    );
  });

  // ADR-0018: the counter is read BEFORE the ticket's transaction and is not rolled back with it, so an aborted ticket leaves a gap.
  // The number is reserved before the transaction on purpose, and this makes it hold even if a caller one day asks from inside one:
  // joined to a transaction, the increment would roll back with it (and concurrent requests would serialize on the counter).
  it('is not part of any transaction: a rolled back unit of work leaves the number used', async () => {
    await counters.deleteMany({});
    await expect(
      db.connection.transaction(async () => {
        await sequence.next('IBU'); // the connection hands its transaction to every operation of the callback, unless it opts out
        throw new Error('the ticket aborted');
      }),
    ).rejects.toThrow('the ticket aborted');
    expect(await sequence.next('IBU')).toBe(2); // 1 is a gap, which is accepted and expected
  });

  // The filter the server receives is `{ _id, tenantId }` and the only unique index is `_id`, so MongoDB does not retry an upsert that loses the race to
  // insert the first counter of a prefix: it answers E11000. These tests force that loss deterministically with a real server error. A document of another
  // tenant under the same `_id` makes the upsert miss its filter and collide on insert; for the race, the collection then swaps it for the winner's counter.
  describe('when the first upsert of a prefix loses the insert race', () => {
    const key = `${TEST_TENANT_ID}:IBU`;
    const raw = () => db.connection.collection<{ _id: string; tenantId: unknown; seq: number }>('counters');

    const losingOnce = (attempts: { count: number }, afterLoss: () => Promise<void>): MongoTicketNumberSequence => {
      const inner = scoped(counters);
      const racing = Object.create(inner) as typeof inner;
      racing.findOneAndUpdate = async (...args) => {
        attempts.count += 1;
        if (attempts.count > 1) return inner.findOneAndUpdate(...args);
        await raw().insertOne({ _id: key, tenantId: toBinary(OTHER_TENANT_ID), seq: 41 });
        try {
          return await inner.findOneAndUpdate(...args);
        } finally {
          await afterLoss();
        }
      };
      return new MongoTicketNumberSequence(racing);
    };

    it('retries once and counts on the counter the winner inserted', async () => {
      await counters.deleteMany({});
      const attempts = { count: 0 };
      const loser = losingOnce(attempts, async () => {
        await raw().deleteOne({ _id: key });
        await raw().insertOne({ _id: key, tenantId: toBinary(TEST_TENANT_ID), seq: 1 }); // the winner took 1
      });
      expect(await loser.next('IBU')).toBe(2);
      expect(attempts.count).toBe(2);
    });

    it('lets a second duplicate key propagate instead of retrying forever', async () => {
      await counters.deleteMany({});
      const attempts = { count: 0 };
      const loser = losingOnce(attempts, () => Promise.resolve()); // the colliding document stays, so the retry collides too
      await expect(loser.next('IBU')).rejects.toMatchObject({ code: 11000 });
      expect(attempts.count).toBe(2);
      await counters.deleteMany({});
    });
  });
});
