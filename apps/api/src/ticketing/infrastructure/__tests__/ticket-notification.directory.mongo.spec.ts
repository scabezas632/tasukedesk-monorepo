import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { expectOk } from '../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { TicketAccessPolicy } from '../../application/ticket-access.policy.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { MongoTicketRepository } from '../persistence/mongo-ticket.repository.js';
import { TicketSchema } from '../persistence/ticket.schema.js';
import type { TicketDoc } from '../persistence/ticket.schema.js';
import { TicketNotificationDirectory } from '../ticket-notification.directory.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const ADA = '00000000-0000-7000-8000-0000000000d1';
const COMPANY = '00000000-0000-7000-8000-0000000000e9';

const agent = (memberships: Array<{ productId: string; role: 'AGENT' | 'SUPERVISOR' | 'PRODUCT_ADMIN' }>, teamIds: string[], tenantAdmin = false): Extract<ActorRef, { type: 'AGENT' }> => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADA,
  tenantAdmin,
  memberships,
  teamIds,
});

const expectFound = <T>(option: { isSome(): boolean; unwrap(): T }): T => {
  expect(option.isSome()).toBe(true);
  return option.unwrap();
};

/** What the notifications context asks of the tickets (SP-17): a ticket's number and assignee, and which tickets an agent still sees. */
describe('TicketNotificationDirectory', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let repository: MongoTicketRepository;
  let directory: TicketNotificationDirectory;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  let sequence = 0;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    const outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tickets.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    repository = new MongoTicketRepository(scoped(tickets), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    directory = new TicketNotificationDirectory(scoped(tickets));
  });
  beforeEach(async () => {
    await tickets.deleteMany({});
  });
  afterAll(async () => {
    await db.close();
  });

  const open = async (productId: string, ownerTeamId: string, companyId: string | null = null): Promise<Ticket> => {
    sequence += 1;
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const ticket = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', sequence)),
          productId,
          ownerTeamId,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'API',
          contactId: CONTACT,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId },
          firstMessageId: ctx.nextId(),
          firstMessageBody: 'My invoice is wrong',
        },
        ctx,
      ),
    );
    expectOk(await repository.save(ticket));
    return ticket;
  };

  it('finds a ticket by any spelling of its id with its number, product, owner team and assignee, and nothing else', async () => {
    const ticket = await open(PRODUCT, HELP_DESK);
    const found = await directory.find(ticket.id.toUpperCase());
    expect(found.isSome() && found.unwrap()).toEqual({ id: ticket.id, number: `IBU-${String(sequence)}`, productId: PRODUCT, ownerTeamId: HELP_DESK, assigneeId: null, contactId: CONTACT, companyId: null, slaDueAt: { FIRST_RESPONSE: null, RESOLUTION: null } });
    expect((await directory.find('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
    expect((await directory.find('not-an-id')).isNone()).toBe(true);
  });

  // ADR-0140 §2: the contact and the company of the ticket AT THAT MOMENT (the snapshot's company), the ids the followers are looked up by.
  it('finds the contact and the company of the ticket: the company is the one of the ticket\'s snapshot, null without one', async () => {
    const withCompany = await open(PRODUCT, HELP_DESK, COMPANY);
    const without = await open(PRODUCT, HELP_DESK);
    expect(expectFound(await directory.find(withCompany.id))).toMatchObject({ contactId: CONTACT, companyId: COMPANY });
    expect(expectFound(await directory.find(without.id))).toMatchObject({ contactId: CONTACT, companyId: null });
  });

  // ADR-0140 §4: a Slack direct message of an SLA notice says when the customer's clock is (or was) due.
  it('finds when each customer SLA clock of the ticket is due, null for a clock without a due instant or a ticket without SLA', async () => {
    const ticket = await open(PRODUCT, HELP_DESK);
    const due = new Date('2026-12-04T15:30:00.000Z');
    await tickets.collection.updateOne({ _id: toBinary(ticket.id) } as never, { $set: { sla: { pausedForCustomerReply: false, firstResponse: null, resolution: { dueAt: due } } } });
    expect(expectFound(await directory.find(ticket.id)).slaDueAt).toEqual({ FIRST_RESPONSE: null, RESOLUTION: due });
    await tickets.collection.updateOne({ _id: toBinary(ticket.id) } as never, { $set: { sla: { pausedForCustomerReply: false, firstResponse: { dueAt: due }, resolution: { dueAt: null } } } });
    expect(expectFound(await directory.find(ticket.id)).slaDueAt).toEqual({ FIRST_RESPONSE: due, RESOLUTION: null });
    await tickets.collection.updateOne({ _id: toBinary(ticket.id) } as never, { $set: { sla: null } });
    expect(expectFound(await directory.find(ticket.id)).slaDueAt).toEqual({ FIRST_RESPONSE: null, RESOLUTION: null });
  });

  // The rule is TicketAccessPolicy.viewerOf, decided by ticketing: the directory must agree with it for every actor and ticket.
  it('says which tickets an agent sees exactly as TicketAccessPolicy.readerOf does (ADR-0063: every ticket of their products)', async () => {
    const own = await open(PRODUCT, HELP_DESK);
    const specialists = await open(PRODUCT, SPECIALISTS);
    const elsewhere = await open(OTHER_PRODUCT, HELP_DESK);
    const all = [own, specialists, elsewhere];
    const actors = [
      agent([{ productId: PRODUCT, role: 'AGENT' }], [HELP_DESK]),
      agent([{ productId: PRODUCT, role: 'AGENT' }], [SPECIALISTS]),
      agent([{ productId: PRODUCT, role: 'SUPERVISOR' }], []),
      agent([{ productId: OTHER_PRODUCT, role: 'AGENT' }], [HELP_DESK]),
      agent([], [], true),
      agent([], [HELP_DESK]),
    ];
    const policy = new TicketAccessPolicy();
    for (const actor of actors) {
      const visible = await directory.visibleTo(actor, all.map((ticket) => ticket.id));
      const expected = all.filter((ticket) => policy.canRead(actor, ticket)).map((ticket) => ticket.id);
      expect([...visible].sort(), JSON.stringify(actor)).toEqual(expected.sort());
    }
  });

  it('sees nothing of an empty list, of ids that are not ids, or of another tenant', async () => {
    const ticket = await open(PRODUCT, HELP_DESK);
    const ada = agent([{ productId: PRODUCT, role: 'AGENT' }], [HELP_DESK]);
    expect((await directory.visibleTo(ada, [])).size).toBe(0);
    expect([...(await directory.visibleTo(ada, ['nope', ticket.id]))]).toEqual([ticket.id]);
    expect((await inTenant(OTHER_TENANT_ID, () => directory.visibleTo(ada, [ticket.id]))).size).toBe(0);
    expect((await inTenant(OTHER_TENANT_ID, () => directory.find(ticket.id))).isNone()).toBe(true);
  });
  // ADR-0055 §6: a specialist reads a ticket escalated to their team, so the notice of that escalation must not hide itself.
  // A specialist reads every ticket of their product since ADR-0063; the escalations still answer for a ticket of a product the scope does not list (none today).
  it('also answers the tickets escalated to a team of the agent, and only with a role in the product', async () => {
    const own = await open(OTHER_PRODUCT, HELP_DESK);
    const escalated = await open(OTHER_PRODUCT, HELP_DESK);
    const escalations = { teamsOf: () => Promise.resolve([]), ticketsEscalatedTo: (teams: readonly string[], ids: readonly string[]) => Promise.resolve(new Set(teams.includes(SPECIALISTS) ? ids.filter((id) => id === escalated.id) : [])) };
    const withEscalations = new TicketNotificationDirectory(scoped(tickets), escalations);
    const specialist = agent([{ productId: OTHER_PRODUCT, role: 'AGENT' }], [SPECIALISTS]);
    expect([...(await withEscalations.visibleTo(specialist, [own.id, escalated.id]))].sort()).toEqual([own.id, escalated.id].sort()); // both of their product
    expect([...(await withEscalations.visibleTo(agent([{ productId: PRODUCT, role: 'AGENT' }], [SPECIALISTS]), [own.id, escalated.id]))]).toEqual([]);
    expect([...(await withEscalations.visibleTo(agent([], [SPECIALISTS]), [own.id, escalated.id]))]).toEqual([]);
    expect([...(await directory.visibleTo(agent([{ productId: PRODUCT, role: 'AGENT' }], [SPECIALISTS]), [own.id, escalated.id]))]).toEqual([]);
  });
});
