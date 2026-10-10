import { ticketingEventSchemas } from '@tasuke/contracts';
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
import { TicketTeamOwnershipReader } from '../ticket-team-ownership.reader.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';

/** ADR-0025: a help desk that owns tickets cannot change level, or its tickets would have an owner that is no longer level 1. */
describe('TicketTeamOwnershipReader (what ChangeTeamLevel asks of ticketing)', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let reader: TicketTeamOwnershipReader;
  let repository: MongoTicketRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    const outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tickets.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    repository = new MongoTicketRepository(scoped(tickets), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    reader = new TicketTeamOwnershipReader(scoped(tickets));
  });
  afterEach(() => {
    vi.restoreAllMocks(); // a failing assertion must not leave the spy installed for the next test
  });
  afterAll(async () => {
    await db.close();
  });

  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const openFor = async (ownerTeamId: string, sequence: number): Promise<void> => {
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const ticket = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', sequence)),
          productId: PRODUCT,
          ownerTeamId,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'API',
          contactId: CONTACT,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ctx.nextId(),
          firstMessageBody: 'My invoice is wrong',
        },
        ctx,
      ),
    );
    expectOk(await repository.save(ticket));
  };

  it('says whether a team owns at least one ticket, and no for a team that owns none, an unknown one or an id that is not one', async () => {
    await tickets.deleteMany({});
    expect(await reader.ownsTickets(HELP_DESK)).toBe(false);
    await openFor(HELP_DESK, 1);
    expect(await reader.ownsTickets(HELP_DESK)).toBe(true);
    expect(await reader.ownsTickets(OTHER_TEAM)).toBe(false);
    expect(await reader.ownsTickets('help-desk')).toBe(false);
  });

  it('finds the team whatever the letter case of its id', async () => {
    await tickets.deleteMany({});
    await openFor(HELP_DESK, 1);
    expect(await reader.ownsTickets(HELP_DESK.toUpperCase())).toBe(true);
  });

  // The plan is that of the filter the reader really sends, taken from the call it makes: a filter written again here could drift from it.
  it('asks through the index by owner team, never a scan, however many tickets there are', async () => {
    await tickets.deleteMany({});
    await openFor(HELP_DESK, 1);
    const asked = vi.spyOn(tickets, 'findOne');
    expect(await reader.ownsTickets(HELP_DESK)).toBe(true);
    expect(asked).toHaveBeenCalledTimes(1);
    const filter = asked.mock.calls[0]?.[0] as unknown as Record<string, unknown>; // the filter the chokepoint sends, the tenant included
    expect(Object.keys(filter).sort()).toEqual(['ownerTeamId', 'tenantId']); // it is a question about the owner team in the tenant, and about nothing else
    const plan = await tickets.find(filter).limit(1).explain('queryPlanner');
    expect(JSON.stringify(plan)).toContain('IXSCAN');
    expect(JSON.stringify(plan)).not.toContain('COLLSCAN');
  });

  it('never answers for the tickets of another tenant (ADR-0030)', async () => {
    await tickets.deleteMany({});
    await openFor(HELP_DESK, 1);
    expect(await inTenant(OTHER_TENANT_ID, () => reader.ownsTickets(HELP_DESK))).toBe(false);
  });
});
