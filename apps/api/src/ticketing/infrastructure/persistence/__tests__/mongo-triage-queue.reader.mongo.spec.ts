import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { aTriageTicket } from '../../../../../test/support/triage-tickets.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { Ticket } from '../../../domain/ticket.js';
import { MongoTicketRepository } from '../mongo-ticket.repository.js';
import { MongoTriageQueueReader, TRIAGE_QUEUE_FILTER, TRIAGE_QUEUE_SORT } from '../mongo-triage-queue.reader.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';
import { triageQueueReaderContract } from './triage-queue.reader.contract.js';

describe('MongoTriageQueueReader', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoTicketRepository;
  let reader: MongoTriageQueueReader;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tickets.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    repository = new MongoTicketRepository(scoped(tickets), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    reader = new MongoTriageQueueReader(scoped(tickets));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([tickets.deleteMany({}), outbox.deleteMany({})]);
  };

  triageQueueReaderContract(() => Promise.resolve({ reader, tickets: repository, reset }));

  // ADR-0018: a ticket in triage has no product, so the indexes that start with it do not serve the queue; it has a PARTIAL index of its own, in the order of the page.
  it('reads the queue in order through its own partial index, without sorting in memory', async () => {
    await reset();
    for (let i = 0; i < 30; i += 1) expectOk(await repository.save(Ticket.fromSnapshot(aTriageTicket({ minutes: i }))));
    const index = (await tickets.collection.indexes()).find((i) => i.partialFilterExpression?.['state'] === 'PENDING_TRIAGE');
    expect(index).toMatchObject({ key: { tenantId: 1, priorityRank: 1, lastMessageAt: 1, _id: 1 } });
    const explained = (await tickets.collection.find({ ...TRIAGE_QUEUE_FILTER, tenantId: toBinary(TEST_TENANT_ID) }, { sort: TRIAGE_QUEUE_SORT, limit: 5 }).explain('queryPlanner')) as { queryPlanner: { winningPlan: unknown } };
    const plan = JSON.stringify(explained.queryPlanner.winningPlan);
    expect(plan).toContain(index?.name as string);
    expect(plan).not.toContain('"SORT"');
  });
});
