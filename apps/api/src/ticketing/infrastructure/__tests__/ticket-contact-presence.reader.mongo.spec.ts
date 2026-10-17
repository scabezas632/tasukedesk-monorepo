import { ticketingEventSchemas } from '@tasuke/contracts';
import { mongo } from 'mongoose';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { expectOk } from '../../../../test/support/result.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { TicketSchema } from '../persistence/ticket.schema.js';
import type { TicketDoc } from '../persistence/ticket.schema.js';
import { MongoTicketRepository } from '../persistence/mongo-ticket.repository.js';
import { TicketContactPresenceReader } from '../ticket-contact-presence.reader.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const OTHER_CONTACT = '00000000-0000-7000-8000-0000000000cd';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';

/** ADR-0032 (update): a product knows a contact that has at least one ticket in it. */
describe('TicketContactPresenceReader (what LinkContactToCompany asks of ticketing)', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let reader: TicketContactPresenceReader;
  let repository: MongoTicketRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    const outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tickets.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    repository = new MongoTicketRepository(scoped(tickets), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    reader = new TicketContactPresenceReader(scoped(tickets));
  });
  afterEach(() => {
    vi.restoreAllMocks(); // a failing assertion must not leave the spy installed for the next test
  });
  afterAll(async () => {
    await db.close();
  });

  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const openFor = async (contactId: string, productId: string, sequence: number): Promise<string> => {
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const ticket = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', sequence)),
          productId,
          ownerTeamId: HELP_DESK,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'API',
          contactId,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ctx.nextId(),
          firstMessageBody: 'My invoice is wrong',
        },
        ctx,
      ),
    );
    expectOk(await repository.save(ticket));
    return ticket.id;
  };

  it('says whether a contact has a ticket in a product: yes for that pair only, no for another contact, another product or an id that is not one', async () => {
    await tickets.deleteMany({});
    expect(await reader.hasTicketIn(CONTACT, PRODUCT)).toBe(false);
    await openFor(CONTACT, PRODUCT, 1);
    expect(await reader.hasTicketIn(CONTACT, PRODUCT)).toBe(true);
    expect(await reader.hasTicketIn(OTHER_CONTACT, PRODUCT)).toBe(false);
    expect(await reader.hasTicketIn(CONTACT, OTHER_PRODUCT)).toBe(false);
    expect(await reader.hasTicketIn('jane', PRODUCT)).toBe(false);
    expect(await reader.hasTicketIn(CONTACT, 'product')).toBe(false);
  });

  it('finds the pair whatever the letter case of the ids', async () => {
    await tickets.deleteMany({});
    await openFor(CONTACT, PRODUCT, 1);
    expect(await reader.hasTicketIn(CONTACT.toUpperCase(), PRODUCT.toUpperCase())).toBe(true);
  });

  it('asks through the index of the contact and the product, never a scan, however many tickets there are', async () => {
    await tickets.deleteMany({});
    await openFor(CONTACT, PRODUCT, 1);
    const asked = vi.spyOn(tickets, 'findOne');
    expect(await reader.hasTicketIn(CONTACT, PRODUCT)).toBe(true);
    expect(asked).toHaveBeenCalledTimes(1);
    const filter = asked.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(filter).toMatchObject({ tenantId: expect.anything() as unknown, contactId: expect.anything() as unknown, productId: expect.anything() as unknown }); // the chokepoint adds the tenant
    const plan = (await tickets.find(filter).limit(1).explain('queryPlanner')) as unknown as { queryPlanner: { winningPlan: unknown } };
    const winning = JSON.stringify(plan.queryPlanner.winningPlan); // the plan the planner chose, not the ones it turned down
    expect(winning).toContain('IXSCAN');
    expect(winning).not.toContain('COLLSCAN');
    expect(winning).toContain('"indexName":"tenantId_1_contactId_1_productId_1_createdAt_-1__id_-1"'); // the index of the tenant, the contact and the product, by name
  });

  // ADR-0057: a ticket classified out of triage tells contacts its product; the event names the ticket, so contacts asks whose ticket it is.
  it('names the contact of a ticket by the id of the ticket: None for a ticket that does not exist, a value that is not an id or another tenant', async () => {
    await tickets.deleteMany({});
    const ticketId = await openFor(CONTACT, PRODUCT, 1);
    expect((await reader.contactOfTicket(ticketId)).unwrap()).toBe(CONTACT);
    expect((await reader.contactOfTicket(ticketId.toUpperCase())).unwrap()).toBe(CONTACT);
    expect((await reader.contactOfTicket(OTHER_CONTACT)).isNone()).toBe(true);
    expect((await reader.contactOfTicket('ticket')).isNone()).toBe(true);
    expect((await inTenant(OTHER_TENANT_ID, () => reader.contactOfTicket(ticketId))).isNone()).toBe(true);
  });

  // ADR-0061 §8: a bounced reply went to the ticket's contact as the ticket keeps it; contacts compares that with the contact's current address.
  it('names the address the replies of a ticket go to: None for a ticket that does not exist, a value that is not an id or another tenant', async () => {
    await tickets.deleteMany({});
    const ticketId = await openFor(CONTACT, PRODUCT, 1);
    expect((await reader.replyRecipientOfTicket(ticketId)).unwrap()).toBe('jane@acme.example.com');
    expect((await reader.replyRecipientOfTicket(OTHER_CONTACT)).isNone()).toBe(true);
    expect((await reader.replyRecipientOfTicket('ticket')).isNone()).toBe(true);
    expect((await inTenant(OTHER_TENANT_ID, () => reader.replyRecipientOfTicket(ticketId))).isNone()).toBe(true);
  });

  // The anonymizer of Phase 4 (ADR-0021) is not built yet: whatever tombstone it leaves in `contact.pii`, an anonymized ticket keeps no address, which is None, never a throw.
  it.each([
    ['set to null', { $set: { 'contact.pii': null } }],
    ['unset', { $unset: { 'contact.pii': '' } }],
    ['emptied', { $set: { 'contact.pii': {} } }],
  ])('names no address for an anonymized ticket whose contact pii was %s', async (_, tombstone) => {
    await tickets.deleteMany({});
    const ticketId = await openFor(CONTACT, PRODUCT, 1);
    await tickets.collection.updateOne({ _id: new mongo.UUID(ticketId) } as never, tombstone);
    expect((await reader.replyRecipientOfTicket(ticketId)).isNone()).toBe(true);
  });

  it('never answers for the tickets of another tenant (ADR-0030)', async () => {
    await tickets.deleteMany({});
    await openFor(CONTACT, PRODUCT, 1);
    expect(await inTenant(OTHER_TENANT_ID, () => reader.hasTicketIn(CONTACT, PRODUCT))).toBe(false);
  });
});
