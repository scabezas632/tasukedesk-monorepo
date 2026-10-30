import { ticketingEventSchemas } from '@tasuke/contracts';
import { mongo } from 'mongoose';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeStatusDirectory, FakeWorkflowDirectory, slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { followUpPorts } from '../../../../test/support/follow-up-ports.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { Message } from '../../domain/message.js';
import type { MessageRepository } from '../../domain/message.repository.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import type { MessageVisibility } from '../../domain/ticket-vocabulary.js';
import { MessageSchema } from '../persistence/message.schema.js';
import type { MessageDoc } from '../persistence/message.schema.js';
import { MongoMessageRepository } from '../persistence/mongo-message.repository.js';
import { MongoTicketRepository } from '../persistence/mongo-ticket.repository.js';
import { TicketSchema } from '../persistence/ticket.schema.js';
import type { TicketDoc } from '../persistence/ticket.schema.js';
import { AddCustomerMessage } from '../../application/add-customer-message.js';
import { AddInternalNote } from '../../application/add-internal-note.js';
import { TicketAccessPolicy } from '../../application/ticket-access.policy.js';
import { scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const REOPEN = '00000000-0000-7000-8000-0000000000c3';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';

const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };
const ada: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] };

/** The real message repository, made to fail AFTER the use case already wrote the ticket in the same transaction. */
class FailingMessages implements MessageRepository {
  mode: 'WORKS' | 'ERR' | 'THROWS' = 'WORKS';
  constructor(private readonly inner: MessageRepository) {}

  save(message: Message) {
    if (this.mode === 'ERR') return Promise.resolve(Err(new ConcurrencyError('Message', message.id)));
    if (this.mode === 'THROWS') return Promise.reject(new Error('the store went away'));
    return this.inner.save(message);
  }

  findById(messageId: string) {
    return this.inner.findById(messageId);
  }

  saveReceived(message: Message) {
    return this.inner.saveReceived(message);
  }

  findByEmailMessageId(messageIds: readonly string[]) {
    return this.inner.findByEmailMessageId(messageIds);
  }

  findByTicket(ticketId: string, options?: { readonly visibility?: MessageVisibility }) {
    return this.inner.findByTicket(ticketId, options);
  }

  findCustomerVisibleByTicket(ticketId: string) {
    return this.inner.findCustomerVisibleByTicket(ticketId);
  }

  hasPublicAgentMessage(ticketId: string) {
    return this.inner.hasPublicAgentMessage(ticketId);
  }
}

/**
 * The ticket and its message are written in ONE transaction (ADR-0021): when the message cannot be saved, the ticket must keep the
 * version, the counters and the instant it had, and no event of either may be left behind. The in-memory fakes have no transaction
 * to roll back, so this runs against the real replica set.
 */
describe('a message that cannot be saved leaves the ticket as it was (AddCustomerMessage, AddInternalNote)', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let messageDocs: Model<MessageDoc>;
  let outbox: Model<OutboxDoc>;
  let ticketId: string;
  let messages: FailingMessages;
  let addCustomerMessage: AddCustomerMessage;
  let addInternalNote: AddInternalNote;
  let clock: FakeClock;
  let statuses: FakeStatusDirectory;
  let logger: FakeAppLogger;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    messageDocs = db.connection.model<MessageDoc>('Message', MessageSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tickets.init(), messageDocs.init(), outbox.init()]);
  });
  afterAll(async () => {
    await db.close();
  });

  beforeEach(async () => {
    await Promise.all([tickets.deleteMany({}), messageDocs.deleteMany({}), outbox.deleteMany({})]);
    clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z')); // per test: none starts at the instant another one left behind
    const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    const unitOfWork = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    const ticketRepository = new MongoTicketRepository(scoped(tickets), writer);
    messages = new FailingMessages(new MongoMessageRepository(scoped(messageDocs), writer));
    statuses = new FakeStatusDirectory();
    logger = new FakeAppLogger();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    statuses.setReopen(PRODUCT, REOPEN);
    const policy = new TicketAccessPolicy();
    addCustomerMessage = new AddCustomerMessage(ticketRepository, messages, statuses, policy, unitOfWork, contexts, new FakeWorkflowDirectory(), logger, followUpPorts(new FakeIdGenerator()), slaKeeper());
    addInternalNote = new AddInternalNote(ticketRepository, messages, statuses, policy, unitOfWork, contexts);

    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'API',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ctx.nextId(),
          firstMessageBody: 'My invoice is wrong',
        },
        ctx,
      ),
    );
    expectOk(await ticketRepository.save(opened));
    ticketId = opened.id;
    clock.advance({ minutes: 5 }); // so that a message that did count would have moved lastMessageAt
  });

  const stored = () => tickets.collection.findOne({ _id: new mongo.UUID(ticketId) } as never) as Promise<Record<string, unknown>>;
  const written = async () => ({ ticket: await stored(), messages: await messageDocs.countDocuments({}), events: await outbox.countDocuments({}) });

  it.each([
    ['a customer message', () => addCustomerMessage.execute({ actor: customer, ticketId, body: 'Any news?' })],
    ['an internal note', () => addInternalNote.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'Looking into it' })],
  ])('keeps the version, the message count and the last message instant when %s comes back as an error', async (_, run) => {
    const before = await written();
    messages.mode = 'ERR';
    expectErr(await run(), ConcurrencyError);
    expect(await written()).toEqual(before);
    expect(before.ticket).toMatchObject({ version: 1, messageCount: 1, lastMessageAt: new Date('2026-06-01T12:00:00.000Z') });
  });

  it.each([
    ['a customer message', () => addCustomerMessage.execute({ actor: customer, ticketId, body: 'Any news?' })],
    ['an internal note', () => addInternalNote.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'Looking into it' })],
  ])('keeps them too when the store throws while saving %s', async (_, run) => {
    const before = await written();
    messages.mode = 'THROWS';
    await expect(run()).rejects.toThrow('the store went away');
    expect(await written()).toEqual(before);
  });

  // ADR-0035: the reopening of a SOLVED ticket and the customer's message are ONE transaction: a message that cannot be saved must not leave the ticket reopened.
  describe('a SOLVED ticket that a customer message would reopen', () => {
    beforeEach(async () => {
      await tickets.collection.updateOne({ _id: new mongo.UUID(ticketId) } as never, { $set: { statusCategory: StatusCategory.SOLVED } });
      statuses.set(PRODUCT, STATUS, StatusCategory.SOLVED);
    });

    it.each([['ERR' as const], ['THROWS' as const]])('stays SOLVED, with no message and no event, when the message cannot be saved (%s)', async (mode) => {
      const before = await written();
      messages.mode = mode;
      const attempt = addCustomerMessage.execute({ actor: customer, ticketId, body: 'Still broken' });
      if (mode === 'ERR') expectErr(await attempt, ConcurrencyError);
      else await expect(attempt).rejects.toThrow('the store went away');
      expect(await written()).toEqual(before);
      expect(before.ticket).toMatchObject({ statusId: new mongo.UUID(STATUS), statusCategory: 'SOLVED' });
      // The workflow directory of this suite does not reference the REOPEN status, so a reopening that committed WOULD be reported: a rolled back one is not.
      expect(logger.warnings).toEqual([]);
    });

    it('is reopened, with its message and both events, once the store works: the retry finds nothing in the way', async () => {
      messages.mode = 'ERR';
      expectErr(await addCustomerMessage.execute({ actor: customer, ticketId, body: 'Still broken' }), ConcurrencyError);
      expect(logger.warnings).toEqual([]);
      messages.mode = 'WORKS';
      expectOk(await addCustomerMessage.execute({ actor: customer, ticketId, body: 'Still broken' }));
      // The control of the empty logger above: the committed reopening is reported, once, with ids only.
      expect(logger.warnings).toEqual([{ event: 'ticket_reopened_outside_its_workflow', fields: { ticketId, productId: PRODUCT, workflowVersion: 1 } }]);
      expect(await stored()).toMatchObject({ statusId: new mongo.UUID(REOPEN), statusCategory: 'OPEN', workflowVersion: 1, version: 2, messageCount: 2 });
      expect((await outbox.find({}).sort({ occurredAt: 1 }).lean()).map((e) => [e.type, e.actor.type]).sort()).toEqual([
        ['ticketing.customer-message-added', 'CONTACT'],
        ['ticketing.ticket-reopened', 'SYSTEM'],
        ['ticketing.ticket-opened', 'SYSTEM'],
      ].sort());
    });
  });

  it('counts the message once the store works again: the failed attempt left nothing in the way', async () => {
    messages.mode = 'ERR';
    expectErr(await addCustomerMessage.execute({ actor: customer, ticketId, body: 'Any news?' }), ConcurrencyError);
    messages.mode = 'WORKS';
    expectOk(await addCustomerMessage.execute({ actor: customer, ticketId, body: 'Any news?' }));
    expect(await stored()).toMatchObject({ version: 2, messageCount: 2, lastMessageAt: clock.now() });
    expect(await messageDocs.countDocuments({})).toBe(1);
  });
});
