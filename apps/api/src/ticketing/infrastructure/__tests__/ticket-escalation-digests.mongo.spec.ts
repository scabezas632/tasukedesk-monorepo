import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FROZEN_AT } from '../../../../test/support/frozen-data.js';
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
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { MongoTicketRepository } from '../persistence/mongo-ticket.repository.js';
import { TicketSchema } from '../persistence/ticket.schema.js';
import type { TicketDoc } from '../persistence/ticket.schema.js';
import { TicketEscalationDigests } from '../ticket-escalation-digests.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const TOPIC = '00000000-0000-7000-8000-0000000000d1';
const TAG_BILLING = '00000000-0000-7000-8000-0000000000e1';
const TAG_VIP = '00000000-0000-7000-8000-0000000000e2';

/** What the escalations context asks of the tickets: what a list of escalations shows of each one, in one read, of the tenant of the context only. */
describe('TicketEscalationDigests', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let repository: MongoTicketRepository;
  let digests: TicketEscalationDigests;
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
    digests = new TicketEscalationDigests(scoped(tickets));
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

  it('answers the number, subject, excerpt and priority of each ticket asked for, by any spelling of its id, and nothing of its contact', async () => {
    const titled = await open('Invoice');
    const untitled = await open(null);

    const found = await digests.digestsOf([titled.id.toUpperCase(), untitled.id, '00000000-0000-7000-8000-0000000000ff', 'not-an-id']);

    expect([...found.entries()]).toEqual([
      [titled.id, { id: titled.id, number: titled.toSnapshot().number, subject: 'Invoice', excerpt: 'My invoice is wrong', priority: 'NORMAL', statusCategory: 'NEW', discarded: false, topicId: null, tagIds: [] }],
      [untitled.id, { id: untitled.id, number: untitled.toSnapshot().number, subject: null, excerpt: 'My invoice is wrong', priority: 'NORMAL', statusCategory: 'NEW', discarded: false, topicId: null, tagIds: [] }],
    ]);
    expect(JSON.stringify([...found.values()])).not.toContain('jane@');
  });

  it('answers the status category of each ticket and whether it was discarded, so a common reply knows which tickets take it (ADR-0076 §3)', async () => {
    const solved = await open('Solved');
    const discarded = await open('Spam');
    await tickets.collection.updateOne({ _id: toBinary(solved.id) }, { $set: { statusCategory: 'SOLVED' } });
    await tickets.collection.updateOne(
      { _id: toBinary(discarded.id) },
      { $set: { state: 'DISCARDED', statusId: null, statusCategory: null, discard: { reason: 'SPAM', discardedAt: new Date('2026-10-21T10:00:00.000Z'), previous: null } } },
    );

    const found = await digests.digestsOf([solved.id, discarded.id]);

    expect(found.get(solved.id)).toMatchObject({ statusCategory: 'SOLVED', discarded: false });
    expect(found.get(discarded.id)).toMatchObject({ statusCategory: null, discarded: true });
  });

  it('answers the topic and the tags of each ticket, so the escalation queues show them (ADR-0155)', async () => {
    const ticket = await open('Invoice');
    const stored = (await repository.findById(ticket.id)).unwrap();
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    expectOk(stored.changeTopic(TOPIC, 'NEW', ctx));
    expectOk(stored.changeTags({ add: [TAG_BILLING, TAG_VIP], remove: [] }, ctx));
    expectOk(await repository.save(stored));

    expect((await digests.digestsOf([ticket.id])).get(ticket.id)).toMatchObject({ topicId: TOPIC, tagIds: [TAG_BILLING, TAG_VIP] });
  });

  it('answers since when the data of a ticket are frozen, and nothing of it once they were erased (ADR-0191 §5)', async () => {
    const [frozen, erased, usual] = [await open('Frozen'), await open('Erased'), await open('Usual')];
    for (const { id } of [frozen, erased]) await tickets.collection.updateOne({ _id: toBinary(id) }, { $set: { frozenAt: FROZEN_AT } });
    await tickets.collection.updateOne({ _id: toBinary(erased.id) }, { $set: { erasedAt: FROZEN_AT } });

    const found = await digests.digestsOf([frozen.id, erased.id, usual.id]);

    expect(found.get(frozen.id)).toMatchObject({ subject: 'Frozen', frozenAt: FROZEN_AT });
    for (const ticket of [erased, usual]) expect(found.get(ticket.id)).not.toHaveProperty('frozenAt');
  });

  it('answers no tags for a ticket stored before tags existed (ADR-0091 §2)', async () => {
    const ticket = await open('Invoice');
    await tickets.collection.updateOne({ _id: toBinary(ticket.id) }, { $unset: { tagIds: '' } });

    expect((await digests.digestsOf([ticket.id])).get(ticket.id)).toMatchObject({ topicId: null, tagIds: [] });
  });

  it('never answers a ticket of another organization', async () => {
    const ticket = await open('Invoice');

    expect((await inTenant(OTHER_TENANT_ID, () => digests.digestsOf([ticket.id]))).size).toBe(0);
    expect(await inTenant(OTHER_TENANT_ID, () => digests.slaFactsOf(ticket.id))).toBeUndefined();
  });

  it('answers the priority and the company of the snapshot of a ticket for its level clocks (ADR-0060), and nothing for an unknown one', async () => {
    const ticket = await open('Invoice');
    expect(await digests.slaFactsOf(ticket.id.toUpperCase())).toEqual({ priority: 'NORMAL', companyId: null });
    const company = '00000000-0000-7000-8000-00000000c0a1';
    const linked = (await repository.findById(ticket.id)).unwrap();
    expectOk(linked.changeContactCompany(company, 'NEW', contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
    expectOk(await repository.save(linked));
    expect(await digests.slaFactsOf(ticket.id)).toEqual({ priority: 'NORMAL', companyId: company });
    expect(await digests.slaFactsOf('00000000-0000-7000-8000-0000000000ff')).toBeUndefined();
    expect(await digests.slaFactsOf('not-an-id')).toBeUndefined();
  });

  it('answers the SLA facts of several tickets in one read, by any spelling of their ids, leaving out unknown ones (ADR-0066 §3)', async () => {
    const first = await open('Invoice');
    const second = await open('Login');
    const company = '00000000-0000-7000-8000-00000000c0a1';
    const linked = (await repository.findById(second.id)).unwrap();
    expectOk(linked.changeContactCompany(company, 'NEW', contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
    expectOk(await repository.save(linked));

    const found = await digests.slaFactsOfMany([first.id.toUpperCase(), second.id, '00000000-0000-7000-8000-0000000000ff', 'not-an-id']);

    expect([...found.entries()]).toEqual([
      [first.id, { priority: 'NORMAL', companyId: null }],
      [second.id, { priority: 'NORMAL', companyId: company }],
    ]);
    expect((await digests.slaFactsOfMany([])).size).toBe(0);
    expect((await inTenant(OTHER_TENANT_ID, () => digests.slaFactsOfMany([first.id]))).size).toBe(0);
  });

  it('reads a stored ticket without a company in its snapshot, or without a snapshot at all, as one without company (R3)', async () => {
    const ticket = await open('Invoice');
    await tickets.collection.updateOne({ _id: toBinary(ticket.id) }, { $unset: { 'contact.companyId': '' } });
    expect(await digests.slaFactsOf(ticket.id)).toEqual({ priority: 'NORMAL', companyId: null });
    await tickets.collection.updateOne({ _id: toBinary(ticket.id) }, { $unset: { contact: '' } });
    expect(await digests.slaFactsOf(ticket.id)).toEqual({ priority: 'NORMAL', companyId: null });
  });
});
