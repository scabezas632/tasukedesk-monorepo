import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { ExternalRemovalSchema } from '../external-removal.schema.js';
import type { ExternalRemovalDoc } from '../external-removal.schema.js';
import { MongoExternalRemovals } from '../mongo-external-removals.js';
import { externalRemovalsContract } from './external-removals.contract.js';

describe('the Mongo store of the copies to remove outside', () => {
  let db: TestDatabase;
  let docs: Model<ExternalRemovalDoc>;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<ExternalRemovalDoc>('ExternalRemoval', ExternalRemovalSchema);
    await docs.init();
  });
  afterAll(async () => {
    await db.close();
  });

  externalRemovalsContract(async () => {
    await docs.deleteMany({});
    return new MongoExternalRemovals(scoped(docs));
  });
});
