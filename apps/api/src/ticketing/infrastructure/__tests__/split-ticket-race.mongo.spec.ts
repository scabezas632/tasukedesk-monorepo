import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeContactDirectory, FakeProductIntakeDirectory, slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketNumberSequence } from '../../../../test/in-memory/in-memory-ticket-number-sequence.js';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { Rendezvous } from '../../../../test/support/rendezvous.js';
import { expectOk } from '../../../../test/support/result.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None } from '../../../shared/kernel/result.js';
import { SplitTicket } from '../../application/split-ticket.js';
import { TicketAccessPolicy } from '../../application/ticket-access.policy.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { MessageSchema } from '../persistence/message.schema.js';
import type { MessageDoc } from '../persistence/message.schema.js';
import { MongoMessageRepository } from '../persistence/mongo-message.repository.js';
import { MongoTicketRepository } from '../persistence/mongo-ticket.repository.js';
import { TicketSchema } from '../persistence/ticket.schema.js';
import type { TicketDoc } from '../persistence/ticket.schema.js';
import { scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const ada: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] };
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

/**
 * ADR-0035 section 5 against the real replica set: a message is split into at most ONE ticket (a unique key of the store), so of two splits that both found none
 * the loser is refused by the key inside its transaction (MongoDB aborts it) and answers the ticket of the winner. The loss is made certain: the loser's first
 * read finds nothing although the winner is committed.
 */
describe('a split that loses the race for the same message (real replica set)', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let messageDocs: Model<MessageDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoTicketRepository;
  let split: SplitTicket;
  let messageId: string;
  let originalId: string;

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

  beforeEach(async () => {
    await Promise.all([tickets.deleteMany({}), messageDocs.deleteMany({}), outbox.deleteMany({})]);
    const ids = new FakeIdGenerator();
    const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), ids);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    const unitOfWork = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    repository = new MongoTicketRepository(scoped(tickets), writer);
    const messages = new MongoMessageRepository(scoped(messageDocs), writer);
    const intake = new FakeProductIntakeDirectory();
    intake.offer({ productId: PRODUCT, prefix: 'IBU', ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1 });
    const contacts = new FakeContactDirectory(ids);
    contacts.add({ contactId: JANE, displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null });
    split = new SplitTicket(repository, messages, new TicketAccessPolicy(), intake, new InMemoryTicketNumberSequence(), contacts, unitOfWork, contexts, slaKeeper());

    const ctx = contexts.create({ actor: customer });
    const firstMessageId = ctx.nextId();
    const original = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 700)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId,
          firstMessageBody: 'My invoice is wrong',
        },
        ctx,
      ),
    );
    expectOk(await repository.save(original));
    const message = expectOk(Message.customerMessage({ ticketId: original.id, productId: PRODUCT, contactId: JANE, body: 'Also, this other thing' }, ctx));
    expectOk(await messages.save(message));
    originalId = original.id;
    messageId = message.id;
  });

  it('is refused by the unique key inside its transaction, rolls back whole, and answers the ticket the winner made', async () => {
    const winner = expectOk(await split.execute({ actor: ada, ticketId: originalId, messageId }));
    expect(winner.created).toBe(true);
    const [tickets1, messages1, events1] = [await tickets.countDocuments({}), await messageDocs.countDocuments({}), await outbox.countDocuments({})];

    vi.spyOn(repository, 'findSplitOf').mockImplementationOnce(() => Promise.resolve(None)); // the loser read before the winner was committed; the later reads are real
    const loser = expectOk(await split.execute({ actor: ada, ticketId: originalId, messageId }));

    expect(loser).toEqual({ ticketId: winner.ticketId, number: winner.number, created: false });
    expect(await tickets.countDocuments({ 'origin.kind': 'SPLIT' })).toBe(1);
    expect([await tickets.countDocuments({}), await messageDocs.countDocuments({}), await outbox.countDocuments({})]).toEqual([tickets1, messages1, events1]); // the loser left nothing behind
  });

  // The use case retries only the refusal of the key of a split (`TicketAlreadyExistsError`), and not a `ConcurrencyError`: a WriteConflict or any other
  // TransientTransactionError does not reach it as one. The store THROWS it (a MongoServerError with the label), the unit of work lets it through and the driver re-runs
  // the whole transaction, which reads the winner this time. Both writers are made to read before either writes, so the conflict is certain.
  it('re-runs a transaction that hits a write conflict: the store throws it, it is never returned as an Err, so the use case has no conflict to retry', async () => {
    const meeting = new Rendezvous(2);
    const read = repository.findSplitOf.bind(repository);
    const reads = vi.spyOn(repository, 'findSplitOf').mockImplementation(async (ticketId, id) => {
      const found = await read(ticketId, id);
      await meeting.wait(); // both have read "no split yet" before either writes
      return found;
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

    const [a, b] = await Promise.all([split.execute({ actor: ada, ticketId: originalId, messageId }), split.execute({ actor: ada, ticketId: originalId, messageId })]);

    expect(expectOk(a).ticketId).toBe(expectOk(b).ticketId);
    expect([expectOk(a).created, expectOk(b).created].filter(Boolean)).toHaveLength(1);
    expect(outcomes).toContain('THROWN TransientTransactionError'); // how the conflict surfaces
    expect(outcomes.filter((outcome) => outcome.startsWith('ERR'))).toEqual([]); // and never as an Err: not a ConcurrencyError, nor the refusal of the key
    expect(reads.mock.calls.length).toBeGreaterThan(2); // the driver ran the transaction again
    expect(await tickets.countDocuments({ 'origin.kind': 'SPLIT' })).toBe(1);
  });

  it('lets two agents split the same message at once: one ticket between them, the same answer to both', async () => {
    for (let round = 0; round < 5; round += 1) {
      await Promise.all([tickets.deleteMany({ 'origin.kind': 'SPLIT' }), outbox.deleteMany({ type: 'ticketing.ticket-opened', 'payload.originKind': 'SPLIT' })]);
      const [a, b] = await Promise.all([split.execute({ actor: ada, ticketId: originalId, messageId }), split.execute({ actor: ada, ticketId: originalId, messageId })]);
      expect(expectOk(a).ticketId).toBe(expectOk(b).ticketId);
      expect(await tickets.countDocuments({ 'origin.kind': 'SPLIT' })).toBe(1);
      expect([expectOk(a).created, expectOk(b).created].filter(Boolean)).toHaveLength(1);
    }
  });
});
