import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { isDuplicateKeyOn } from '../../../../shared/infrastructure/persistence/mongo-errors.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { CustomerSubscriptionSchema } from '../customer-subscription.schema.js';
import type { CustomerSubscriptionDoc } from '../customer-subscription.schema.js';
import { MongoCustomerSubscriptionRepository } from '../mongo-customer-subscription.repository.js';
import { AGENT_A, aSubscription, CONTACT_1, customerSubscriptionRepositoryContract } from './customer-subscription.repository.contract.js';

describe('MongoCustomerSubscriptionRepository', () => {
  let db: TestDatabase;
  let model: Model<CustomerSubscriptionDoc>;
  let repository: MongoCustomerSubscriptionRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<CustomerSubscriptionDoc>('CustomerSubscription', CustomerSubscriptionSchema);
    await model.init();
    repository = new MongoCustomerSubscriptionRepository(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });

  customerSubscriptionRepositoryContract(() => Promise.resolve({ repository, reset: async () => { await model.deleteMany({}); } }));

  it('has the tenant-led indexes under their fixed names, and only the one per agent and target is unique', async () => {
    const indexes = (await model.collection.indexes()).filter((i) => i.name !== '_id_');
    expect(indexes.map((i) => [i.name, i.key, i.unique === true])).toEqual([
      ['customer_subscription_agent_target', { tenantId: 1, agentId: 1, target: 1, targetId: 1 }, true],
      ['customer_subscription_target', { tenantId: 1, target: 1, targetId: 1 }, false],
    ]);
  });

  it('refuses a second subscription of the same agent and target at the index, never a silent duplicate', async () => {
    await model.deleteMany({});
    await repository.add(aSubscription());
    const duplicate = aSubscription();
    const failure = await model.collection.insertOne({ _id: toBinary(duplicate.id), tenantId: (await model.findOne().lean())!.tenantId, agentId: toBinary(AGENT_A), target: 'CONTACT', targetId: toBinary(CONTACT_1), createdAt: duplicate.createdAt } as never).then(() => undefined, (error: unknown) => error);
    expect(isDuplicateKeyOn(failure, 'tenantId', 'agentId', 'target', 'targetId')).toBe(true);
  });

  it('stores ids and the instant only: no name, no address', async () => {
    await model.deleteMany({});
    await repository.add(aSubscription());
    const raw = await model.collection.findOne({});
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'agentId', 'createdAt', 'target', 'targetId', 'tenantId']);
  });
});
