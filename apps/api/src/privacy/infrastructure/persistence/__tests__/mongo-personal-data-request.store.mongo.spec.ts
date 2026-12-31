import { privacyEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { MongoPersonalDataRequestStore } from '../mongo-personal-data-request.store.js';
import { PersonalDataRequestSchema } from '../personal-data-request.schema.js';
import type { PersonalDataRequestDoc } from '../personal-data-request.schema.js';
import { personalDataRequestStoreContract } from './personal-data-request.store.contract.js';

describe('the Mongo store of the requests about personal data', () => {
  let db: TestDatabase;
  let docs: Model<PersonalDataRequestDoc>;
  let outbox: Model<OutboxDoc>;
  let store: MongoPersonalDataRequestStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<PersonalDataRequestDoc>('PersonalDataRequest', PersonalDataRequestSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([docs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(privacyEventSchemas)) schemas.register(type, schema); // the real contracts
    store = new MongoPersonalDataRequestStore(scoped(docs), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });

  personalDataRequestStoreContract(() =>
    Promise.resolve({
      store,
      reset: async () => void (await Promise.all([docs.deleteMany({}), outbox.deleteMany({})])),
      events: async () => (await outbox.find().sort({ _id: 1 }).lean()).map((row) => row.type),
    }),
  );
});
