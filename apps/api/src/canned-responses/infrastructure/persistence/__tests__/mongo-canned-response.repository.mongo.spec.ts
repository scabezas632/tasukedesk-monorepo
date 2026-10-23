import { cannedResponsesEventSchemas } from '@tasuke/contracts';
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
import { CannedResponseSchema } from '../canned-response.schema.js';
import type { CannedResponseDoc } from '../canned-response.schema.js';
import { MongoCannedResponseRepository } from '../mongo-canned-response.repository.js';
import { cannedResponseRepositoryContract } from './canned-response.repository.contract.js';

describe('MongoCannedResponseRepository', () => {
  let db: TestDatabase;
  let replies: Model<CannedResponseDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoCannedResponseRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    replies = db.connection.model<CannedResponseDoc>('CannedResponse', CannedResponseSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([replies.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(cannedResponsesEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoCannedResponseRepository(scoped(replies), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([replies.deleteMany({}), outbox.deleteMany({})]);
  };
  const events = async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload }));

  cannedResponseRepositoryContract(() => Promise.resolve({ repository, reset, events }));

  it('keeps the uniqueness of titles and shortcuts in partial unique indexes over the active replies, each starting with the tenant', async () => {
    const indexes = await replies.collection.indexes();
    const byName = (fields: string): (typeof indexes)[number] | undefined => indexes.find((index) => Object.keys(index.key).join(',') === fields);
    expect(byName('tenantId,productId,scope,ownerId,titleKey')).toMatchObject({ unique: true, partialFilterExpression: { status: 'ACTIVE' } });
    expect(byName('tenantId,productId,scope,ownerId,shortcut')).toMatchObject({ unique: true, partialFilterExpression: { status: 'ACTIVE', shortcut: { $type: 'string' } } });
    expect(byName('tenantId,productId,scope,ownerId,_id')).toBeDefined();
  });
});
