import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { MongoSlackEnvelopeInbox, SlackInboxSchema } from '../mongo-slack-envelope-inbox.js';
import type { SlackInboxDoc } from '../mongo-slack-envelope-inbox.js';
import { slackEnvelopeInboxContract } from './slack-envelope-inbox.contract.js';

const T0 = new Date('2026-10-13T12:00:00.000Z');

describe('MongoSlackEnvelopeInbox', () => {
  let db: TestDatabase;
  let model: Model<SlackInboxDoc>;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<SlackInboxDoc>('SlackInbox', SlackInboxSchema);
    await model.init();
  });
  afterAll(async () => {
    await db.close();
  });

  slackEnvelopeInboxContract(
    async () => {
      await model.deleteMany({});
      return new MongoSlackEnvelopeInbox(scoped(model));
    },
    (work) => inTenant(TEST_TENANT_ID, work),
  );

  it('lets exactly one of two connections racing with the same envelope take it (a hand-over, ADR-0054 §4)', async () => {
    await model.deleteMany({});
    const inbox = new MongoSlackEnvelopeInbox(scoped(model));

    const taken = await inTenant(TEST_TENANT_ID, () => Promise.all([inbox.firstDelivery('envelope:e1', T0), inbox.firstDelivery('envelope:e1', T0)]));

    expect(taken.filter(Boolean)).toHaveLength(1);
    expect(await inTenant(OTHER_TENANT_ID, () => inbox.firstDelivery('envelope:e1', T0))).toBe(true);
  });
});
