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
});
