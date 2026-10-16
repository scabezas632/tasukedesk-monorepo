import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { MongoSlackThreadOrder, SlackThreadCursorSchema } from '../mongo-slack-thread-order.js';
import type { SlackThreadCursorDoc } from '../mongo-slack-thread-order.js';
import { slackThreadOrderContract } from './slack-thread-order.contract.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';

describe('MongoSlackThreadOrder', () => {
  let db: TestDatabase;
  let model: Model<SlackThreadCursorDoc>;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<SlackThreadCursorDoc>('SlackThreadCursor', SlackThreadCursorSchema);
    await model.init();
  });
  afterAll(async () => {
    await db.close();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  slackThreadOrderContract(
    async () => {
      await model.deleteMany({});
      return new MongoSlackThreadOrder(scoped(model));
    },
    (work) => inTenant(TEST_TENANT_ID, work),
  );

  it('keeps each organization apart', async () => {
    await model.deleteMany({});
    const order = new MongoSlackThreadOrder(scoped(model));
    await inTenant(TEST_TENANT_ID, () => order.acknowledge(TICKET, 1));

    expect(await inTenant(OTHER_TENANT_ID, () => order.settledThrough(TICKET))).toBe(0);
    expect(await inTenant(TEST_TENANT_ID, () => order.settledThrough(TICKET))).toBe(1);
  });

  it('asks the primary whether a number may post: a secondary may not have the acknowledgement yet', async () => {
    await model.deleteMany({});
    const order = new MongoSlackThreadOrder(scoped(model));
    const findOne = vi.spyOn(model, 'findOne');

    await inTenant(TEST_TENANT_ID, () => order.settledThrough(TICKET));

    const query = findOne.mock.results[0]?.value as { getOptions(): { readPreference?: { mode?: string } | string } } | undefined;
    const preference = query?.getOptions().readPreference;
    expect(typeof preference === 'string' ? preference : preference?.mode).toBe('primary');
  });

  it('settles every acknowledgement of concurrent consumers', async () => {
    await model.deleteMany({});
    const order = new MongoSlackThreadOrder(scoped(model));

    await inTenant(TEST_TENANT_ID, () => Promise.all([5, 3, 1, 4, 2].map((number) => order.acknowledge(TICKET, number))));

    expect(await inTenant(TEST_TENANT_ID, () => order.settledThrough(TICKET))).toBe(5);
  });
});
