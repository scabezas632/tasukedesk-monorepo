import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { documentsRead, openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { MongoSlackThreads, SlackThreadSchema } from '../mongo-slack-threads.js';
import type { SlackThreadDoc } from '../mongo-slack-threads.js';
import { slackThreadsContract } from './slack-threads.contract.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const T0 = new Date('2026-10-13T12:00:00.000Z');

describe('MongoSlackThreads', () => {
  let db: TestDatabase;
  let model: Model<SlackThreadDoc>;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<SlackThreadDoc>('SlackThread', SlackThreadSchema);
    await model.init();
  });
  afterAll(async () => {
    await db.close();
  });

  slackThreadsContract(
    async () => {
      await model.deleteMany({});
      return new MongoSlackThreads(scoped(model));
    },
    (work) => inTenant(TEST_TENANT_ID, work),
  );

  it('lets exactly one of several runs racing to open a thread claim it', async () => {
    await model.deleteMany({});
    const threads = new MongoSlackThreads(scoped(model));

    const claims = await inTenant(TEST_TENANT_ID, () => Promise.all(['a', 'b', 'c', 'd'].map((who) => threads.claim(TICKET, 'C1', who, T0))));

    expect(claims.filter((claim) => claim.kind === 'CLAIMED')).toHaveLength(1);
  });

  it('finds the ticket of a thread reading only that thread, however many the channel has', async () => {
    await model.deleteMany({});
    const threads = new MongoSlackThreads(scoped(model));
    const ticketOf = (n: number): string => `00000000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`;
    await inTenant(TEST_TENANT_ID, async () => {
      for (let n = 0; n < 20; n += 1) {
        await threads.claim(ticketOf(n), 'C1', 'a', T0);
        await threads.complete(ticketOf(n), 'C1', 'a', `1.00${String(n).padStart(2, '0')}`, T0);
      }
      expect(await threads.ticketAt('C1', '1.0007')).toBe(ticketOf(7));
      expect(await documentsRead(db, model.collection.collectionName, () => threads.ticketAt('C1', '1.0007'))).toBe(1);
      expect(await documentsRead(db, model.collection.collectionName, () => threads.ticketAt('C1', '9.9999'))).toBe(0); // a thread that is no ticket's
    });
  });

  it('keeps each organization apart', async () => {
    await model.deleteMany({});
    const threads = new MongoSlackThreads(scoped(model));
    await inTenant(TEST_TENANT_ID, async () => {
      await threads.claim(TICKET, 'C1', 'a', T0);
      await threads.complete(TICKET, 'C1', 'a', '1.0001', T0);
    });

    expect(await inTenant(OTHER_TENANT_ID, () => threads.find(TICKET, 'C1'))).toBeUndefined();
  });
});
