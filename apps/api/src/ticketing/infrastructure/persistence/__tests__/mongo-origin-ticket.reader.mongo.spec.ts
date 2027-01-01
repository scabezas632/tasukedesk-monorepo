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
import { MongoOriginTicketReader, ORIGIN_TICKET_PROJECTION } from '../mongo-origin-ticket.reader.js';
import { MongoTicketDependencyRepository } from '../mongo-ticket-dependency.repository.js';
import { MongoTicketRepository } from '../mongo-ticket.repository.js';
import { TicketDependencySchema } from '../ticket-dependency.schema.js';
import type { TicketDependencyDoc } from '../ticket-dependency.schema.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';
import { originTicketReaderContract } from './origin-ticket.reader.contract.js';

describe('MongoOriginTicketReader', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let dependencies: Model<TicketDependencyDoc>;
  let outbox: Model<OutboxDoc>;
  let writer: AggregateWriter;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    dependencies = db.connection.model<TicketDependencyDoc>('TicketDependency', TicketDependencySchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tickets.init(), dependencies.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    writer = new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas));
  });
  afterAll(async () => {
    await db.close();
  });

  originTicketReaderContract(() =>
    Promise.resolve({
      reader: new MongoOriginTicketReader(scoped(tickets), scoped(dependencies)),
      tickets: new MongoTicketRepository(scoped(tickets), writer),
      dependencies: new MongoTicketDependencyRepository(scoped(dependencies), writer),
      reset: async () => {
        await Promise.all([tickets.deleteMany({}), dependencies.deleteMany({}), outbox.deleteMany({})]);
      },
    }),
  );

  it("never reads the customer's address: the projection names only what the view shows (golden rule 7)", () => {
    expect(Object.keys(ORIGIN_TICKET_PROJECTION).sort()).toEqual(['contact.companyId', 'contact.pii.displayName', 'contactId', 'frozenAt', 'productId', 'source']);
  });
});
