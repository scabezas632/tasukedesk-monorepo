import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { seedTriageTicket } from '../../../../../test/support/triage-seed.mjs';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { MessageSchema } from '../message.schema.js';
import type { MessageDoc } from '../message.schema.js';
import { MongoMessageRepository } from '../mongo-message.repository.js';
import { MongoTicketRepository } from '../mongo-ticket.repository.js';
import { MongoTriageQueueReader } from '../mongo-triage-queue.reader.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';

/**
 * The test and development seed of triage tickets (`test/support/triage-seed.mjs`) writes documents by hand, because no route opens a triage ticket yet (SP-4 will).
 * This pins its layout to the real stores: what it writes is a ticket the repository loads, a message the thread reads and a row of the queue.
 */
describe('the triage seed writes what the stores read', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let messages: Model<MessageDoc>;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    messages = db.connection.model<MessageDoc>('Message', MessageSchema);
    const outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tickets.init(), messages.init(), outbox.init()]);
  });
  afterAll(async () => {
    await db.close();
  });

  it('is a ticket in triage with a TRI- number from the tenant counter, its first message and a row of the queue', async () => {
    const outbox = db.connection.model<OutboxDoc>('Outbox');
    const writer = new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(new EventSchemaRegistry()));
    const first = await seedTriageTicket(db.connection.db as NonNullable<typeof db.connection.db>, { tenantId: TEST_TENANT_ID, subject: 'Where does this go?', body: 'Hello\n\nsupport', priority: 'HIGH' });
    const second = await seedTriageTicket(db.connection.db as NonNullable<typeof db.connection.db>, { tenantId: TEST_TENANT_ID });
    expect([first.number, second.number]).toEqual(['TRI-1', 'TRI-2']);

    const ticket = (await new MongoTicketRepository(scoped(tickets), writer).findById(first.id)).unwrap();
    expect(ticket.toSnapshot()).toMatchObject({ number: 'TRI-1', productId: null, ownerTeamId: null, state: { type: 'PENDING_TRIAGE' }, priority: 'HIGH', source: 'EMAIL', subject: 'Where does this go?', excerpt: 'Hello support', messageCount: 1 });
    const thread = await new MongoMessageRepository(scoped(messages), writer).findByTicket(first.id);
    expect(thread.map((m) => [m.toSnapshot().visibility, m.toSnapshot().author.type, m.toSnapshot().body])).toEqual([['PUBLIC', 'CONTACT', 'Hello\n\nsupport']]);
    expect((await new MongoTriageQueueReader(scoped(tickets)).page({ limit: 5 })).map((row) => row.number)).toEqual(['TRI-1', 'TRI-2']);
  });
});
