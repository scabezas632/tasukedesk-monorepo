import { ticketingEventSchemas } from '@tasuke/contracts';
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
import { MongoTicketRelationRepository } from '../mongo-ticket-relation.repository.js';
import { TicketRelationSchema } from '../ticket-relation.schema.js';
import type { TicketRelationDoc } from '../ticket-relation.schema.js';
import { ticketRelationRepositoryContract } from './ticket-relation.repository.contract.js';

describe('MongoTicketRelationRepository', () => {
  let db: TestDatabase;
  let relations: Model<TicketRelationDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoTicketRelationRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    relations = db.connection.model<TicketRelationDoc>('TicketRelation', TicketRelationSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([relations.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoTicketRelationRepository(scoped(relations), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([relations.deleteMany({}), outbox.deleteMany({})]);
  };
  const events = async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload }));

  ticketRelationRepositoryContract(() => Promise.resolve({ repository, reset, events }));

  it('keeps every index tenant-first, with one unique key per pair', async () => {
    const indexes = await relations.collection.indexes();
    const keys = indexes.filter((index) => index.name !== '_id_').map((index) => ({ fields: Object.keys(index.key), unique: index.unique === true }));
    expect(keys).toEqual(expect.arrayContaining([{ fields: ['tenantId', 'a', 'b'], unique: true }, { fields: ['tenantId', 'b'], unique: false }]));
    for (const { fields } of keys) expect(fields[0]).toBe('tenantId');
  });
});
