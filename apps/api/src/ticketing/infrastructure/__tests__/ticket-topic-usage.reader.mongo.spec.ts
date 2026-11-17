import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { TicketTopicUsageReader } from '../ticket-topic-usage.reader.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const TOPIC = '00000000-0000-7000-8000-0000000000d1';
const OTHER_TOPIC = '00000000-0000-7000-8000-0000000000d2';

/** ADR-0114 §1-2: a topic some ticket has, in any state, is not deleted; the usages say how many tickets have it. */
describe('TicketTopicUsageReader (what DeleteTopic and GetTopicUsages ask of ticketing)', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let reader: TicketTopicUsageReader;
  let repository: MongoTicketRepository;
  let sequence = 0;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    const outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tickets.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    repository = new MongoTicketRepository(scoped(tickets), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    reader = new TicketTopicUsageReader(scoped(tickets));
  });
  beforeEach(async () => {
    await tickets.deleteMany({});
  });
  afterEach(() => {
    vi.restoreAllMocks(); // a failing assertion must not leave the spy installed for the next test
  });
  afterAll(async () => {
    await db.close();
  });

  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const openWith = async (productId: string, topicId: string | null): Promise<void> => {
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    sequence += 1;
    const ticket = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', sequence)),
          productId,
          ownerTeamId: HELP_DESK,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'API',
          contactId: CONTACT,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ctx.nextId(),
          firstMessageBody: 'My invoice is wrong',
          topicId,
        },
        ctx,
      ),
    );
    expectOk(await repository.save(ticket));
  };

  it('counts the tickets of the product with the topic, and nothing for another topic, another product, an unknown id or a value that is not one', async () => {
    expect(await reader.countWithTopic(PRODUCT, TOPIC, 10)).toBe(0);
    await openWith(PRODUCT, TOPIC);
    await openWith(PRODUCT, TOPIC);
    await openWith(PRODUCT, OTHER_TOPIC);
    await openWith(PRODUCT, null);
    await openWith(OTHER_PRODUCT, TOPIC);
    expect(await reader.countWithTopic(PRODUCT, TOPIC, 10)).toBe(2);
    expect(await reader.countWithTopic(PRODUCT.toUpperCase(), TOPIC.toUpperCase(), 10)).toBe(2);
    expect(await reader.countWithTopic(PRODUCT, '00000000-0000-7000-8000-0000000000d9', 10)).toBe(0);
    expect(await reader.countWithTopic(PRODUCT, 'billing', 10)).toBe(0);
  });

  it('stops counting at the limit', async () => {
    for (let i = 0; i < 3; i += 1) await openWith(PRODUCT, TOPIC);
    expect(await reader.countWithTopic(PRODUCT, TOPIC, 2)).toBe(2);
    expect(await reader.countWithTopic(PRODUCT, TOPIC, 1)).toBe(1);
  });

  // The plan is that of the filter the reader really sends, taken from the call it makes: a filter written again here could drift from it.
  it('reads only keys of the index by product and topic, never a document nor a scan', async () => {
    for (let i = 0; i < 3; i += 1) await openWith(PRODUCT, TOPIC);
    await openWith(PRODUCT, OTHER_TOPIC);
    const asked = vi.spyOn(tickets, 'find');
    expect(await reader.countWithTopic(PRODUCT, TOPIC, 2)).toBe(2);
    expect(asked).toHaveBeenCalledTimes(1);
    const filter = asked.mock.calls[0]?.[0] as unknown as Record<string, unknown>; // the filter the chokepoint sends, the tenant included
    expect(Object.keys(filter).sort()).toEqual(['productId', 'tenantId', 'topicId']);
    const plan = JSON.stringify(await tickets.find(filter, { _id: 1 }).limit(2).explain('executionStats'));
    expect(plan).toContain('"indexName":"tenantId_1_productId_1_topicId_1_createdAt_-1__id_-1"');
    expect(plan).not.toContain('COLLSCAN');
    expect(plan).toContain('"totalDocsExamined":0');
  });

  it('never counts the tickets of another tenant (ADR-0030)', async () => {
    await openWith(PRODUCT, TOPIC);
    expect(await inTenant(OTHER_TENANT_ID, () => reader.countWithTopic(PRODUCT, TOPIC, 10))).toBe(0);
  });
});
