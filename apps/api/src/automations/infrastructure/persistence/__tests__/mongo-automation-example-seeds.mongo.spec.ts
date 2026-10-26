import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { AutomationExampleSeedSchema } from '../automation-example-seed.schema.js';
import type { AutomationExampleSeedDoc } from '../automation-example-seed.schema.js';
import { MongoAutomationExampleSeeds } from '../mongo-automation-example-seeds.js';
import { automationExampleSeedsContract } from './automation-example-seeds.contract.js';

describe('MongoAutomationExampleSeeds', () => {
  let db: TestDatabase;
  let model: Model<AutomationExampleSeedDoc>;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<AutomationExampleSeedDoc>('AutomationExampleSeed', AutomationExampleSeedSchema);
    await model.init();
  });
  afterAll(async () => {
    await db.close();
  });

  automationExampleSeedsContract(() =>
    Promise.resolve({
      seeds: new MongoAutomationExampleSeeds(scoped(model)),
      reset: async () => {
        await model.deleteMany({});
      },
    }),
  );
});
