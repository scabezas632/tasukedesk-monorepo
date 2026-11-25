import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { DomainError } from '../../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import { Ticket } from '../../../domain/ticket.js';
import type { TicketCustomFieldValue } from '../../../domain/ticket-custom-fields.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import { MongoCustomFieldUnificationTickets } from '../mongo-custom-field-unification-tickets.js';
import { MongoTicketRepository } from '../mongo-ticket.repository.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';
import { CONTACT, PRODUCT, STATUS, TEAM } from './ticket.repository.contract.js';

const LOCAL_PLAN = '00000000-0000-7000-8000-00000000a001';
const LOCAL_NOTES = '00000000-0000-7000-8000-00000000a002';
const ORG_PLAN = '00000000-0000-7000-8000-00000000f001';
const ORG_NOTES = '00000000-0000-7000-8000-00000000f002';
const OTHER = '00000000-0000-7000-8000-00000000a003';
const CANARY_TEXT = 'Canary unification text';

class StopHere extends DomainError {
  readonly code = 'STOP_HERE';
}

const plan = (value: string, label = 'Pro'): TicketCustomFieldValue => ({ fieldId: LOCAL_PLAN, key: 'plan', type: 'SELECT', fill: 'MANUAL', value, label });
const notes: TicketCustomFieldValue = { fieldId: LOCAL_NOTES, key: 'notes', type: 'TEXT', fill: 'MANUAL', value: CANARY_TEXT };
const other: TicketCustomFieldValue = { fieldId: OTHER, key: 'seats', type: 'NUMBER', fill: 'MANUAL', value: 3 };

describe('MongoCustomFieldUnificationTickets (ADR-0120 §5 «Unificar»)', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoTicketRepository;
  let runner: MongoTransactionRunner;
  let store: MongoCustomFieldUnificationTickets;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const system = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  let sequence = 1;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tickets.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    runner = new MongoTransactionRunner(db.connection);
    repository = new MongoTicketRepository(scoped(tickets), new AggregateWriter(runner, outbox, new OutboxMapper(schemas)));
    store = new MongoCustomFieldUnificationTickets(scoped(tickets));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([tickets.deleteMany({}), outbox.deleteMany({})]);
  });

  const aTicketWith = async (values: readonly TicketCustomFieldValue[]): Promise<string> => {
    sequence += 1;
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', sequence)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'API',
          contactId: CONTACT,
          contact: { displayName: 'Persona', email: 'persona@example.test', companyId: null },
          firstMessageId: system().nextId(),
          firstMessageBody: 'Hola',
        },
        system(),
      ),
    );
    const ticket = Ticket.fromSnapshot({ ...opened.toSnapshot(), version: 0, customFields: values.map((v) => ({ ...v })) });
    expectOk(await repository.save(ticket));
    return ticket.id;
  };
  const valuesOf = async (id: string): Promise<readonly TicketCustomFieldValue[]> => (await repository.findById(id)).unwrap().toSnapshot().customFields;
  const RENAME = { from: LOCAL_PLAN, to: ORG_PLAN, key: 'Plan' };

  it('rewrites the entry of a value to the organization field and its key, keeping the value, its label and the other values', async () => {
    const id = await aTicketWith([other, plan('pro')]);
    expect(await store.rewriteBatch(RENAME, 10)).toBe(1);
    expect(await valuesOf(id)).toEqual([other, { ...plan('pro'), fieldId: ORG_PLAN, key: 'Plan' }]);
  });

  it('rewrites a TEXT value under `pii` together with its entry, so the ticket still reads', async () => {
    const id = await aTicketWith([notes]);
    expect(await store.rewriteBatch({ from: LOCAL_NOTES, to: ORG_NOTES, key: 'notes' }, 10)).toBe(1);
    expect(await valuesOf(id)).toEqual([{ ...notes, fieldId: ORG_NOTES }]);
    expect(await tickets.collection.countDocuments({ 'pii.customFieldTexts.fieldId': toBinary(LOCAL_NOTES) })).toBe(0);
    expect(await tickets.collection.countDocuments({ 'pii.customFieldTexts.fieldId': toBinary(ORG_NOTES) })).toBe(1);
  });

  it('works in batches and is idempotent: a second pass over rewritten tickets rewrites none', async () => {
    const ids = await Promise.all([1, 2, 3, 4, 5].map(() => aTicketWith([plan('basic', 'Básico')])));
    expect(await store.rewriteBatch(RENAME, 2)).toBe(2);
    expect(await store.countHolding(LOCAL_PLAN)).toBe(3);
    expect(await store.rewriteBatch(RENAME, 2)).toBe(2);
    expect(await store.rewriteBatch(RENAME, 2)).toBe(1);
    expect(await store.rewriteBatch(RENAME, 2)).toBe(0);
    for (const id of ids) expect((await valuesOf(id))[0]).toMatchObject({ fieldId: ORG_PLAN, key: 'Plan', value: 'basic', label: 'Básico' });
  });

  it('rolls a batch back whole when its unit of work fails, and the next run takes it again (resumable)', async () => {
    const id = await aTicketWith([notes, plan('pro')]);
    const failed = await runner.run(async () => {
      await store.rewriteBatch({ from: LOCAL_NOTES, to: ORG_NOTES, key: 'notes' }, 10);
      return Err(new StopHere('interrupted'));
    });
    expect(failed.isErr()).toBe(true);
    expect(await valuesOf(id)).toEqual([notes, plan('pro')]);
    expect(expectOk(await runner.run(async () => Ok(await store.rewriteBatch({ from: LOCAL_NOTES, to: ORG_NOTES, key: 'notes' }, 10))))).toBe(1);
    expect(await valuesOf(id)).toEqual([{ ...notes, fieldId: ORG_NOTES }, plan('pro')]);
  });

  it('takes a ticket written again with the old id after a pass in the next pass', async () => {
    const id = await aTicketWith([plan('pro')]);
    const stale = (await repository.findById(id)).unwrap();
    expect(await store.rewriteBatch(RENAME, 10)).toBe(1);
    // An agent's save that loaded the ticket before the pass writes the old id back (the rewrite does not bump the version, so it succeeds).
    const edited = Ticket.fromSnapshot({ ...stale.toSnapshot(), customFields: [plan('basic', 'Básico')] });
    expectOk(await repository.save(edited));
    expect(await store.countHolding(LOCAL_PLAN)).toBe(1);
    expect(await store.rewriteBatch(RENAME, 10)).toBe(1);
    expect(await valuesOf(id)).toEqual([{ ...plan('basic', 'Básico'), fieldId: ORG_PLAN, key: 'Plan' }]);
  });

  it('checks the values through the tenant-scoped collection inside the unit of work, reading at most one ticket id and never a value', async () => {
    await aTicketWith([notes, plan('pro')]);
    const scopedTickets = scoped(tickets);
    const findOne = vi.spyOn(scopedTickets, 'findOne');
    const driverCount = vi.spyOn(scopedTickets.driver, 'countDocuments');
    expect(await new MongoCustomFieldUnificationTickets(scopedTickets).holdsValueOutside(LOCAL_PLAN, 'SELECT', ['basic'])).toBe(true);
    expect(driverCount).not.toHaveBeenCalled();
    expect(findOne).toHaveBeenCalledTimes(1);
    expect(findOne.mock.calls[0]?.[1]).toMatchObject({ projection: { _id: 1 } });
    expect(JSON.stringify(await findOne.mock.results[0]?.value)).not.toContain(CANARY_TEXT);
  });

  it('reads only ticket ids to rewrite them: no value reaches the process', async () => {
    await aTicketWith([notes]);
    const scopedTickets = scoped(tickets);
    const find = vi.spyOn(scopedTickets, 'find');
    await new MongoCustomFieldUnificationTickets(scopedTickets).rewriteBatch({ from: LOCAL_NOTES, to: ORG_NOTES, key: 'notes' }, 10);
    expect(find).toHaveBeenCalledTimes(1);
    expect(find.mock.calls[0]?.[1]).toMatchObject({ projection: { _id: 1 } });
    expect(JSON.stringify(await find.mock.results[0]?.value)).not.toContain(CANARY_TEXT);
  });

  it('tells whether a ticket holds an option value the organization field lacks, for a SELECT and a MULTI_SELECT, without other fields interfering', async () => {
    await aTicketWith([plan('pro'), { ...other, value: 99 }]);
    await aTicketWith([{ fieldId: OTHER, key: 'tags', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['a', 'b'], label: ['A', 'B'] }]);
    expect(await store.holdsValueOutside(LOCAL_PLAN, 'SELECT', ['basic', 'pro'])).toBe(false);
    expect(await store.holdsValueOutside(LOCAL_PLAN, 'SELECT', ['basic'])).toBe(true);
    expect(await store.holdsValueOutside(OTHER, 'MULTI_SELECT', ['a', 'b', 'c'])).toBe(false);
    expect(await store.holdsValueOutside(OTHER, 'MULTI_SELECT', ['a'])).toBe(true);
  });

  it('finds the tickets of a field through the multikey index of the inbox filter, never by scanning the collection (no new index)', async () => {
    for (let i = 0; i < 30; i += 1) await aTicketWith(i % 3 === 0 ? [plan('pro')] : [other]);
    const filter = { tenantId: toBinary(TEST_TENANT_ID), 'customFields.fieldId': toBinary(LOCAL_PLAN) };
    const explained = JSON.stringify(await tickets.collection.find(filter as never, { projection: { _id: 1 } }).explain('queryPlanner'));
    expect(explained).toContain('ticket_custom_field_values');
    expect(explained).not.toContain('COLLSCAN');
  });

  it('counts, checks and rewrites the tickets of the tenant of the work in progress only (ADR-0030)', async () => {
    const id = await aTicketWith([plan('pro')]);
    expect(await inTenant(OTHER_TENANT_ID, () => store.countHolding(LOCAL_PLAN))).toBe(0);
    expect(await inTenant(OTHER_TENANT_ID, () => store.holdsValueOutside(LOCAL_PLAN, 'SELECT', ['basic']))).toBe(false);
    expect(await store.holdsValueOutside(LOCAL_PLAN, 'SELECT', ['basic'])).toBe(true);
    expect(await inTenant(OTHER_TENANT_ID, () => store.rewriteBatch(RENAME, 10))).toBe(0);
    expect((await valuesOf(id))[0]?.fieldId).toBe(LOCAL_PLAN);
    expect(await store.countHolding(LOCAL_PLAN)).toBe(1);
  });
});
