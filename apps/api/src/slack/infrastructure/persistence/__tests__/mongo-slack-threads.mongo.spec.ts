import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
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
