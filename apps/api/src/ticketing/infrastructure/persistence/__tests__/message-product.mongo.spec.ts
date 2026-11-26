import { ticketingEventSchemas } from '@tasuke/contracts';
import { mongo } from 'mongoose';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Ok } from '../../../../shared/kernel/result.js';
import { Message } from '../../../domain/message.js';
import { Ticket } from '../../../domain/ticket.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import { MessageSchema } from '../message.schema.js';
import type { MessageDoc } from '../message.schema.js';
import { MongoMessageRepository } from '../mongo-message.repository.js';
import { MongoTicketRepository } from '../mongo-ticket.repository.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';
import { CONTACT, OTHER_PRODUCT, PRODUCT, STATUS, TEAM } from './ticket.repository.contract.js';

/**
 * ADR-0104 §6: a message carries the product of its ticket, so that a search restricted to some products filters its candidates in the query itself. It is
 * stamped when the message is written (from the ticket as the same unit of work sees it) and follows the ticket when a triage ticket is classified (ADR-0018).
 * Absent means unknown: a restricted search never matches it.
 */
describe('the product of a message (ADR-0104 §6)', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let messages: Model<MessageDoc>;
  let outbox: Model<OutboxDoc>;
  let uow: MongoTransactionRunner;
  let ticketRepository: MongoTicketRepository;
  let messageRepository: MongoMessageRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    messages = db.connection.model<MessageDoc>('Message', MessageSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tickets.init(), messages.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    uow = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(uow, outbox, new OutboxMapper(schemas));
    ticketRepository = new MongoTicketRepository(scoped(tickets), writer, undefined, scoped(messages));
    messageRepository = new MongoMessageRepository(scoped(messages), writer, scoped(tickets));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([tickets.deleteMany({}), messages.deleteMany({}), outbox.deleteMany({})]);
  });

  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  let sequence = 0;
  const contact = { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null };
  const aProductTicket = (): Ticket => {
    sequence += 1;
    const c = ctx();
    return expectOk(
      Ticket.open(
        { number: expectOk(TicketNumber.of('IBU', sequence)), productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, source: 'API', contactId: CONTACT, contact, firstMessageId: c.nextId(), firstMessageBody: 'Hola' },
        c,
      ),
    );
  };
  const aTriageTicket = (): Ticket => {
    sequence += 1;
    const c = ctx();
    return expectOk(Ticket.openInTriage({ number: expectOk(TicketNumber.of('TRI', sequence)), source: 'EMAIL', contactId: CONTACT, contact, firstMessageId: c.nextId(), firstMessageBody: 'Hola' }, c));
  };
  const aMessageOf = (ticket: Ticket, productId: string | null): Message => expectOk(Message.customerMessage({ ticketId: ticket.id, productId, contactId: CONTACT, body: 'Mi factura' }, ctx()));
  const productOf = async (message: Message): Promise<unknown> => (await messages.collection.findOne({ _id: new mongo.UUID(message.id) } as never))?.['productId'];

  it('stamps a new message with the product of its ticket', async () => {
    const ticket = aProductTicket();
    expectOk(await ticketRepository.save(ticket));
    const message = aMessageOf(ticket, PRODUCT);
    expectOk(await messageRepository.save(message));
    expect(await productOf(message)).toEqual(new mongo.UUID(PRODUCT));
  });

  it('reads the ticket the same unit of work saved just before the message (a new ticket and its first message)', async () => {
    const ticket = aProductTicket();
    const message = aMessageOf(ticket, PRODUCT);
    expectOk(
      await uow.run(async () => {
        expectOk(await ticketRepository.save(ticket));
        expectOk(await messageRepository.save(message));
        return Ok(undefined);
      }),
    );
    expect(await productOf(message)).toEqual(new mongo.UUID(PRODUCT));
  });

  it('leaves the product out for a message of a ticket in triage, and of a ticket that is not stored (unknown, so a restricted search never matches it)', async () => {
    const triage = aTriageTicket();
    expectOk(await ticketRepository.save(triage));
    const inTriage = aMessageOf(triage, null);
    const orphan = aMessageOf(aProductTicket(), PRODUCT);
    expectOk(await messageRepository.save(inTriage));
    expectOk(await messageRepository.save(orphan));
    expect(await productOf(inTriage)).toBeUndefined();
    expect(await productOf(orphan)).toBeUndefined();
  });

  it('keeps the product of a message through a later save of it', async () => {
    const ticket = aProductTicket();
    expectOk(await ticketRepository.save(ticket));
    const reply = expectOk(Message.scheduleReply({ ticketId: ticket.id, productId: PRODUCT, agentId: TEAM, body: 'Ya salió.', signature: null, senderName: 'Ana', sendAt: new Date() }, ctx()));
    expectOk(await messageRepository.save(reply));
    const stored = (await messageRepository.findById(reply.id)).unwrap();
    expectOk(stored.cancelDelivery(TEAM, ctx()));
    expectOk(await messageRepository.save(stored));
    expect(await productOf(reply)).toEqual(new mongo.UUID(PRODUCT));
  });

  it('gives the messages of a triage ticket its product when it is classified, in the same unit of work, and touches no other ticket', async () => {
    const triage = aTriageTicket();
    const other = aTriageTicket();
    expectOk(await ticketRepository.save(triage));
    expectOk(await ticketRepository.save(other));
    const [first, second, untouched] = [aMessageOf(triage, null), aMessageOf(triage, null), aMessageOf(other, null)];
    for (const message of [first, second, untouched]) expectOk(await messageRepository.save(message));

    const classified = (await ticketRepository.findById(triage.id)).unwrap();
    expectOk(classified.triage({ productId: OTHER_PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1 }, ctx()));
    expectOk(await ticketRepository.save(classified));

    expect(await productOf(first)).toEqual(new mongo.UUID(OTHER_PRODUCT));
    expect(await productOf(second)).toEqual(new mongo.UUID(OTHER_PRODUCT));
    expect(await productOf(untouched)).toBeUndefined();
  });

  it('never stamps a message of another tenant when a ticket with the same id is classified', async () => {
    const triage = aTriageTicket();
    expectOk(await ticketRepository.save(triage));
    const foreign = { _id: new mongo.UUID(ctx().nextId()), tenantId: new mongo.UUID(OTHER_TENANT_ID), ticketId: new mongo.UUID(triage.id), visibility: 'PUBLIC', version: 1, pii: { body: 'x' } };
    await messages.collection.insertOne(foreign as never);
    const classified = (await ticketRepository.findById(triage.id)).unwrap();
    expectOk(classified.triage({ productId: OTHER_PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1 }, ctx()));
    expectOk(await ticketRepository.save(classified));
    expect((await messages.collection.findOne({ _id: foreign._id } as never))?.['productId']).toBeUndefined();
    expect(await inTenant(OTHER_TENANT_ID, () => messages.collection.countDocuments({ productId: { $exists: true } } as never))).toBe(0);
  });
});
