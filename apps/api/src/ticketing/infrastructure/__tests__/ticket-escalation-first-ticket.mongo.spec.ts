import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { expectOk } from '../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { MongoTicketRepository } from '../persistence/mongo-ticket.repository.js';
import { TicketSchema } from '../persistence/ticket.schema.js';
import type { TicketDoc } from '../persistence/ticket.schema.js';
import { TicketEscalationFirstTicketReader } from '../ticket-escalation-first-ticket.reader.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';

/** What the escalations ask of the first ticket of an escalation to sort by it: its version, priority and subject now, of the tenant of the context only. */
describe('TicketEscalationFirstTicketReader (ADR-0161 §9)', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let repository: MongoTicketRepository;
  let reader: TicketEscalationFirstTicketReader;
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
    reader = new TicketEscalationFirstTicketReader(scoped(tickets));
  });
  beforeEach(async () => {
    await tickets.deleteMany({});
  });
  afterAll(async () => {
    await db.close();
  });

  const open = async (subject: string | null): Promise<Ticket> => {
    sequence += 1;
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const ticket = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', sequence)),
          productId: PRODUCT,
          ownerTeamId: HELP_DESK,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'API',
          contactId: CONTACT,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ctx.nextId(),
          firstMessageBody: 'My invoice is wrong',
          subject,
        },
        ctx,
      ),
    );
    expectOk(await repository.save(ticket));
    return ticket;
  };

  it('answers the version, priority and subject of a ticket now, by any spelling of its id, and nothing else of it', async () => {
    const ticket = await open('Invoice');
    const first = await reader.factsOf(ticket.id.toUpperCase());
    expect(first).toEqual({ version: 1, priority: 'NORMAL', subject: 'Invoice' });
    const loaded = (await repository.findById(ticket.id)).unwrap();
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    expectOk(loaded.changePriority('URGENT', 'NEW', ctx));
    expectOk(loaded.changeSubject('Refund', 'NEW', ctx));
    expectOk(await repository.save(loaded));
    const changed = await reader.factsOf(ticket.id);
    expect(changed).toMatchObject({ priority: 'URGENT', subject: 'Refund' });
    expect(changed?.version).toBeGreaterThan(first?.version ?? 0);
    expect(JSON.stringify(changed)).not.toContain('jane@');
  });

  it('answers no subject for a ticket without one, and nothing for an unknown id, a malformed one or a ticket of another tenant', async () => {
    const untitled = await open(null);
    expect(await reader.factsOf(untitled.id)).toMatchObject({ subject: null });
    expect(await reader.factsOf('00000000-0000-7000-8000-0000000000ff')).toBeUndefined();
    expect(await reader.factsOf('not-an-id')).toBeUndefined();
    expect(await inTenant(OTHER_TENANT_ID, () => reader.factsOf(untitled.id))).toBeUndefined();
  });
});
