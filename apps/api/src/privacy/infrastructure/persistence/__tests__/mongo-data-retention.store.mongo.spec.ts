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
import { DataRetentionSchema } from '../data-retention.schema.js';
import type { DataRetentionDoc } from '../data-retention.schema.js';
import { MongoDataRetentionStore } from '../mongo-data-retention.store.js';
import { dataRetentionStoreContract } from './data-retention.store.contract.js';

describe('the Mongo store of how long data is kept', () => {
  let db: TestDatabase;
  let docs: Model<DataRetentionDoc>;
  let outbox: Model<OutboxDoc>;
  let store: MongoDataRetentionStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<DataRetentionDoc>('DataRetention', DataRetentionSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([docs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(privacyEventSchemas)) schemas.register(type, schema); // the real contracts
    store = new MongoDataRetentionStore(scoped(docs), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });

  dataRetentionStoreContract(async () => {
    await Promise.all([docs.deleteMany({}), outbox.deleteMany({})]);
    return { store, events: async () => (await outbox.find().sort({ _id: 1 }).lean()).map((row) => row.type) };
  });
});
