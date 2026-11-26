import { linearEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { LinearConnectionSchema } from '../linear-connection.schema.js';
import type { LinearConnectionDoc } from '../linear-connection.schema.js';
import { LinearConnectionAttemptSchema, MongoLinearConnectionAttemptStore } from '../mongo-linear-connection-attempt.store.js';
import type { LinearConnectionAttemptDoc } from '../mongo-linear-connection-attempt.store.js';
import { MongoLinearConnectionRepository } from '../mongo-linear-connection.repository.js';
import { linearConnectionAttemptStoreContract, linearConnectionRepositoryContract } from './linear-persistence.contract.js';

describe('Mongo Linear persistence (ADR-0124 §1)', () => {
  let db: TestDatabase;
  let connections: Model<LinearConnectionDoc>;
  let attempts: Model<LinearConnectionAttemptDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoLinearConnectionRepository;
  let store: MongoLinearConnectionAttemptStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    connections = db.connection.model<LinearConnectionDoc>('LinearConnection', LinearConnectionSchema);
    attempts = db.connection.model<LinearConnectionAttemptDoc>('LinearConnectionAttempt', LinearConnectionAttemptSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([connections.init(), attempts.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(linearEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoLinearConnectionRepository(scoped(connections), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    store = new MongoLinearConnectionAttemptStore(scoped(attempts));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([connections.deleteMany({}), attempts.deleteMany({}), outbox.deleteMany({})]);
  };
  const events = async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload }));

  describe('MongoLinearConnectionRepository', () => {
    linearConnectionRepositoryContract(() => Promise.resolve({ repository, reset, events }));

    it('keeps one connection per organization with a unique index, and attempts with a TTL index', async () => {
      const connectionIndexes = await connections.collection.indexes();
      expect(connectionIndexes.find((index) => index.name === 'linear_connections_one_per_tenant')).toMatchObject({ key: { tenantId: 1 }, unique: true });
      const attemptIndexes = await attempts.collection.indexes();
      expect(attemptIndexes.find((index) => index.key['expiresAt'] === 1)).toMatchObject({ expireAfterSeconds: 0 });
    });
  });

  describe('MongoLinearConnectionAttemptStore', () => {
    linearConnectionAttemptStoreContract(() => Promise.resolve({ store, reset }));
  });
});
