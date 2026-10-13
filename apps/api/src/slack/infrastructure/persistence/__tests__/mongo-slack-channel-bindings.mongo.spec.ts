import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { MongoSlackChannelBindings, SlackChannelBindingSchema } from '../mongo-slack-channel-bindings.js';
import type { SlackChannelBindingDoc } from '../mongo-slack-channel-bindings.js';
import { aBinding, slackChannelBindingsContract } from './slack-channel-bindings.contract.js';

describe('MongoSlackChannelBindings', () => {
  let db: TestDatabase;
  let model: Model<SlackChannelBindingDoc>;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<SlackChannelBindingDoc>('SlackChannelBinding', SlackChannelBindingSchema);
    await model.init();
  });
  afterAll(async () => {
    await db.close();
  });

  slackChannelBindingsContract(
    async () => {
      await model.deleteMany({});
      return new MongoSlackChannelBindings(scoped(model));
    },
    (work) => inTenant(TEST_TENANT_ID, work),
  );

  it('keeps each organization apart', async () => {
    await model.deleteMany({});
    const bindings = new MongoSlackChannelBindings(scoped(model));
    await inTenant(TEST_TENANT_ID, () => bindings.put(aBinding()));

    expect(await inTenant(OTHER_TENANT_ID, () => bindings.find(aBinding().key))).toBeUndefined();
    await inTenant(OTHER_TENANT_ID, () => bindings.put(aBinding({ channelId: 'C0ELSE' })));
    expect(await inTenant(TEST_TENANT_ID, () => bindings.find(aBinding().key))).toMatchObject({ channelId: 'C0SUPPORT' });
  });
});
