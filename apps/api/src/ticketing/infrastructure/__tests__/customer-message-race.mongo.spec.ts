import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeContactDirectory, FakeProductIntakeDirectory, FakeStatusDirectory, FakeWorkflowDirectory, slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketNumberSequence } from '../../../../test/in-memory/in-memory-ticket-number-sequence.js';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { Rendezvous } from '../../../../test/support/rendezvous.js';
import { expectOk } from '../../../../test/support/result.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { EventSchemaRegistry } from '../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { AddCustomerMessage } from '../../application/add-customer-message.js';
import { TicketAccessPolicy } from '../../application/ticket-access.policy.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import type { TicketOrigin } from '../../domain/ticket-vocabulary.js';
import { MessageSchema } from '../persistence/message.schema.js';
import type { MessageDoc } from '../persistence/message.schema.js';
import { MongoMessageRepository } from '../persistence/mongo-message.repository.js';
import { MongoTicketRepository } from '../persistence/mongo-ticket.repository.js';
import { TicketSchema } from '../persistence/ticket.schema.js';
import type { TicketDoc } from '../persistence/ticket.schema.js';
import { scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const NEW_STATUS = '00000000-0000-7000-8000-0000000000c1';
const CLOSED_STATUS = '00000000-0000-7000-8000-0000000000c6';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

/**
 * ADR-0035 section 2 against the real replica set: the follow-up of a ticket is UNIQUE, so of two messages that both found none the one that loses is refused by the
 * key INSIDE its transaction (MongoDB aborts it), and the use case reads the winner in a new one and adds its message there. Two concurrent requests only reach this
 * by luck of timing (the transaction of the loser usually conflicts and is retried by the runner), so the loss is made certain here: the loser's first read of the
 * chain finds nothing although the winner is already committed.
 */
describe('a customer message that loses the race for the follow-up of a CLOSED ticket (real replica set)', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let messageDocs: Model<MessageDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoTicketRepository;
  let addCustomerMessage: AddCustomerMessage;
  let contexts: DefaultDomainContextFactory;
  let closedId: string;
  let sequence = 0;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    messageDocs = db.connection.model<MessageDoc>('Message', MessageSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tickets.init(), messageDocs.init(), outbox.init()]);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await db.close();
  });

  const store = async (statusId: string, category: StatusCategory, origin?: TicketOrigin): Promise<Ticket> => {
    sequence += 1;
    const ctx = contexts.create({ actor: customer });
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 900 + sequence)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId,
          workflowVersion: 1,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ctx.nextId(),
          firstMessageBody: 'My invoice is wrong',
          ...(origin === undefined ? {} : { origin }),
        },
        ctx,
      ),
    );
    const ticket = Ticket.fromSnapshot({ ...opened.toSnapshot(), version: 0, state: { type: 'PRODUCT', statusId, statusCategory: category, workflowVersion: 1 } });
    expectOk(await repository.save(ticket));
    return ticket;
  };

  beforeEach(async () => {
    await Promise.all([tickets.deleteMany({}), messageDocs.deleteMany({}), outbox.deleteMany({})]);
    contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator());
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    const unitOfWork = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    repository = new MongoTicketRepository(scoped(tickets), writer);
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, NEW_STATUS, StatusCategory.NEW);
    statuses.set(PRODUCT, CLOSED_STATUS, StatusCategory.CLOSED);
    const intake = new FakeProductIntakeDirectory();
    intake.offer({ productId: PRODUCT, prefix: 'IBU', ownerTeamId: TEAM, statusId: NEW_STATUS, workflowVersion: 1 });
    const ids = new FakeIdGenerator();
    const contacts = new FakeContactDirectory(ids);
    contacts.add({ contactId: JANE, displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null });
    addCustomerMessage = new AddCustomerMessage(
      repository,
      new MongoMessageRepository(scoped(messageDocs), writer),
      statuses,
      new TicketAccessPolicy(),
      unitOfWork,
      contexts,
      new FakeWorkflowDirectory(),
      new FakeAppLogger(),
      { intake, numbers: new InMemoryTicketNumberSequence(), contacts },
      slaKeeper(),
    );
    closedId = (await store(CLOSED_STATUS, StatusCategory.CLOSED)).id;
  });

  it('is refused by the unique key inside its transaction, rolls back whole, and adds its message to the follow-up of the winner', async () => {
    const winner = await store(NEW_STATUS, StatusCategory.NEW, { kind: 'FOLLOW_UP', ticketId: closedId });
    const events = await outbox.countDocuments({});
    vi.spyOn(repository, 'findFollowUpOf').mockImplementationOnce(() => Promise.resolve(None)); // the loser read before the winner was committed; the later reads are real
    const { ticketId, messageId } = expectOk(await addCustomerMessage.execute({ actor: customer, ticketId: closedId, body: 'the loser' }));

    expect(ticketId).toBe(winner.id);
    expect(await tickets.countDocuments({ 'origin.kind': 'FOLLOW_UP' })).toBe(1);
    expect(await tickets.countDocuments({})).toBe(2); // the closed ticket and the winner: the loser's ticket left nothing behind
    expect(await messageDocs.countDocuments({ _id: toBinary(messageId), ticketId: toBinary(winner.id) })).toBe(1); // its message is in the winner's ticket
    expect(await messageDocs.countDocuments({})).toBe(1); // and the only message there is: the loser's first message was rolled back with its ticket
    expect(await outbox.countDocuments({ type: 'ticketing.ticket-opened' })).toBe(0); // the loser's ticket-opened was rolled back too (the winner of the fixture records none)
    expect(await outbox.countDocuments({ type: 'ticketing.customer-message-added' })).toBe(1); // the loser's message, announced once, on the winner
    expect(await outbox.countDocuments({})).toBe(events + 1);
    expect((await repository.findById(winner.id)).unwrap().toSnapshot()).toMatchObject({ messageCount: 2 });
  });

  // The use case retries only the refusal of the follow-up key. A conflict between two transactions is not a `ConcurrencyError` either: the store THROWS it (a
  // MongoServerError labelled TransientTransactionError), the unit of work lets it through and the driver runs the whole transaction again, which reads what the
  // winner committed. Both requests are made to read before either writes, so the conflict is certain, and the saves are watched to see how it surfaces.
  describe('two customer messages at once: a write conflict is re-run by the driver and never returned as an Err', () => {
    const watch = (read: 'findById' | 'findFollowUpOf'): { outcomes: string[]; reads: { mock: { calls: unknown[] } } } => {
      const meeting = new Rendezvous(2);
      const original = (repository[read] as (id: string) => Promise<unknown>).bind(repository);
      const reads = vi.spyOn(repository, read).mockImplementation(async (id: string) => {
        const found = await original(id);
        await meeting.wait(); // both have read the same state before either writes
        return found as never;
      });
      const write = repository.save.bind(repository);
      const outcomes: string[] = [];
      vi.spyOn(repository, 'save').mockImplementation(async (ticket) => {
        try {
          const result = await write(ticket);
          outcomes.push(result.isOk() ? 'OK' : `ERR ${result.unwrapErr().code}`);
          return result;
        } catch (error) {
          outcomes.push(`THROWN ${(error as { hasErrorLabel?: (label: string) => boolean }).hasErrorLabel?.('TransientTransactionError') === true ? 'TransientTransactionError' : String(error)}`);
          throw error;
        }
      });
      return { outcomes, reads };
    };

    it('on an open ticket (a stale version): both messages are added, the counter counts both', async () => {
      const open = await store(NEW_STATUS, StatusCategory.NEW);
      const { outcomes, reads } = watch('findById');
      const [a, b] = await Promise.all([
        addCustomerMessage.execute({ actor: customer, ticketId: open.id, body: 'first' }),
        addCustomerMessage.execute({ actor: customer, ticketId: open.id, body: 'second' }),
      ]);
      expectOk(a);
      expectOk(b);
      expect(outcomes).toContain('THROWN TransientTransactionError');
      expect(outcomes.filter((outcome) => outcome.startsWith('ERR'))).toEqual([]); // not a ConcurrencyError, which the use case would not retry
      expect(reads.mock.calls.length).toBeGreaterThan(2);
      expect((await repository.findById(open.id)).unwrap().toSnapshot()).toMatchObject({ messageCount: 3, version: 3 });
      expect(await messageDocs.countDocuments({ ticketId: toBinary(open.id) })).toBe(2);
    });

    it('on a CLOSED ticket (the key of the follow-up): one follow-up between them, both messages in it', async () => {
      const { outcomes, reads } = watch('findFollowUpOf');
      const [a, b] = await Promise.all([
        addCustomerMessage.execute({ actor: customer, ticketId: closedId, body: 'first' }),
        addCustomerMessage.execute({ actor: customer, ticketId: closedId, body: 'second' }),
      ]);
      expect(expectOk(a).ticketId).toBe(expectOk(b).ticketId);
      expect(outcomes).toContain('THROWN TransientTransactionError');
      expect(outcomes.filter((outcome) => outcome.startsWith('ERR'))).toEqual([]);
      expect(reads.mock.calls.length).toBeGreaterThan(2);
      expect(await tickets.countDocuments({ 'origin.kind': 'FOLLOW_UP' })).toBe(1);
      expect((await repository.findById(expectOk(a).ticketId)).unwrap().toSnapshot()).toMatchObject({ messageCount: 2 });
    });
  });
});
