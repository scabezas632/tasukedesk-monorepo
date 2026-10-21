import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { SLACK_HOME_VIEW_RETENTION_MS } from '../../../application/ports/slack-home.js';
import { MongoSlackHomeViewers, SlackHomeViewSchema } from '../mongo-slack-home-viewers.js';
import type { SlackHomeViewDoc } from '../mongo-slack-home-viewers.js';
import { slackHomeViewersContract } from './slack-home-viewers.contract.js';

const ADA = '00000000-0000-7000-8000-0000000000a1';

describe('MongoSlackHomeViewers', () => {
  let db: TestDatabase;
  let model: Model<SlackHomeViewDoc>;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<SlackHomeViewDoc>('SlackHomeView', SlackHomeViewSchema);
    await model.init();
  });
  afterAll(async () => {
    await db.close();
  });

  slackHomeViewersContract(
    async () => {
      await model.deleteMany({});
      return new MongoSlackHomeViewers(scoped(model));
    },
    (work) => inTenant(TEST_TENANT_ID, work),
  );

  it('keeps each organization\'s entries apart', async () => {
    await model.deleteMany({});
    const viewers = new MongoSlackHomeViewers(scoped(model));

    await inTenant(TEST_TENANT_ID, () => viewers.opened('U0ADA', ADA, TTL_SAFE_EPOCH));

    expect(await inTenant(OTHER_TENANT_ID, () => viewers.slackUsersOf([ADA], TTL_SAFE_EPOCH))).toEqual([]);
    await inTenant(OTHER_TENANT_ID, () => viewers.forget('U0ADA'));
    expect(await inTenant(TEST_TENANT_ID, () => viewers.slackUsersOf([ADA], TTL_SAFE_EPOCH))).toEqual(['U0ADA']);
  });

  it('stores ids and instants only, unique per Slack user, expiring 14 days after the last opening and found by agent', async () => {
    await model.deleteMany({});
    await inTenant(TEST_TENANT_ID, () => new MongoSlackHomeViewers(scoped(model)).opened('U0ADA', ADA, TTL_SAFE_EPOCH));

    const [doc] = await model.collection.find({}).toArray();
    expect(Object.keys(doc ?? {}).sort()).toEqual(['_id', 'agentId', 'lastOpenedAt', 'slackUserId', 'tenantId']);
    const indexes = await model.collection.indexes();
    expect(indexes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: { tenantId: 1, slackUserId: 1 }, unique: true }),
        expect.objectContaining({ key: { tenantId: 1, agentId: 1, lastOpenedAt: 1 } }),
        expect.objectContaining({ key: { lastOpenedAt: 1 }, expireAfterSeconds: SLACK_HOME_VIEW_RETENTION_MS / 1000 }),
      ]),
    );
  });
});
