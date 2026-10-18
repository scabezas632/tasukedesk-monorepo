import { Schema } from 'mongoose';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../kernel/domain-context.js';
import type { DomainEvent } from '../../../kernel/domain-event.js';
import { eventOf } from '../../../kernel/event-factory.js';
import { Err } from '../../../kernel/result.js';
import type { TenantId } from '../../../kernel/tenant-id.js';
import { TenantContext } from '../../tenancy/tenant-context.js';
import { AggregateWriter } from '../aggregate-writer.js';
import type { VersionedDoc } from '../aggregate-writer.js';
import { EventSchemaRegistry } from '../event-schema-registry.js';
import { MongoTransactionRunner } from '../mongo-transaction-runner.js';
import { OutboxMapper } from '../outbox.mapper.js';
import { OutboxSchema } from '../outbox.schema.js';
import type { OutboxDoc } from '../outbox.schema.js';
import { TicketEventCounterSchema, TicketEventSequencer } from '../ticket-event-sequencer.js';
import type { TicketEventCounterDoc } from '../ticket-event-sequencer.js';
import { TenantScopedCollection } from '../tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../uuid-binary.js';
import type { Binary } from '../uuid-binary.js';

interface ThingDoc extends VersionedDoc {
  tenantId: Binary;
}

const TICKET_A = '00000000-0000-7000-8000-00000000000a';
const TICKET_B = '00000000-0000-7000-8000-00000000000b';

/**
 * D32: every event a ticket's Slack thread tells gets the next number of that ticket when it is recorded, in the transaction that records it, so the
 * thread can post in the order the events were recorded whichever API replica recorded them and whatever their ids say.
 */
describe('TicketEventSequencer (numbers per ticket at record time)', () => {
  let db: TestDatabase;
  let outbox: Model<OutboxDoc>;
  let counters: Model<TicketEventCounterDoc>;
  let things: Model<ThingDoc>;
  const tenants = new TenantContext();
  let writer: AggregateWriter;
  let runner: MongoTransactionRunner;
  const clock = new FakeClock();
  const ids = new FakeIdGenerator();

  beforeAll(async () => {
    db = await openTestDatabase();
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    counters = db.connection.model<TicketEventCounterDoc>('TicketEventCounter', TicketEventCounterSchema);
    things = db.connection.model<ThingDoc>('Thing', new Schema<ThingDoc>({ _id: Schema.Types.UUID, version: Number, tenantId: Schema.Types.UUID }, { collection: 'things', versionKey: false }));
    await Promise.all([outbox.init(), counters.init(), things.init()]);
    const registry = new EventSchemaRegistry();
    registry.register('ticketing.ticket-assigned', z.strictObject({ ticketId: z.uuid() }));
    registry.register('ticketing.internal-note-added', z.strictObject({ ticketId: z.uuid(), messageId: z.uuid() }));
    registry.register('escalations.escalation-taken', z.strictObject({ escalationId: z.uuid(), ticketIds: z.array(z.uuid()) }));
    for (const type of ['escalations.ticket-linked', 'escalations.ticket-unlinked']) registry.register(type, z.strictObject({ escalationId: z.uuid(), ticketId: z.uuid(), windowKey: z.uuid(), teamId: z.uuid() }));
    registry.register('ticketing.ticket-viewed', z.strictObject({ ticketId: z.uuid() })); // a ticket event no thread tells
    runner = new MongoTransactionRunner(db.connection);
    writer = new AggregateWriter(runner, outbox, new OutboxMapper(registry), tenants, new TicketEventSequencer(new TenantScopedCollection(counters, tenants)));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([outbox.deleteMany({}), counters.deleteMany({}), things.deleteMany({})]);
  });

  const ctxOf = (tenantId: TenantId) => new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'SYSTEM', tenantId, reason: 'test' } });
  /** An event with a chosen id: two replicas mint ids independently, so a later record may carry a smaller id. */
  const event = (type: string, payload: Record<string, unknown>, id: string, tenantId: TenantId = TEST_TENANT_ID): DomainEvent => ({
    ...eventOf(type, { type: 'Ticket', id: TICKET_A, productId: null }, payload, ctxOf(tenantId)),
    id,
  });
  const record = (events: DomainEvent[], tenantId: TenantId = TEST_TENANT_ID) => tenants.run(tenantId, () => writer.record(events));
  const sequenceOf = async (id: string): Promise<Record<string, number> | undefined> => {
    const row = await outbox.findById(toBinary(id)).lean<OutboxDoc>();
    return row?.ticketSequence === undefined ? undefined : Object.fromEntries(row.ticketSequence.map((entry) => [fromBinary(entry.ticketId), entry.number]));
  };

  it('numbers the events of one ticket in the order they are recorded, whatever order their ids sort in', async () => {
    const later = '00000000-0000-7000-8000-0000000000f2';
    const earlier = '00000000-0000-7000-8000-0000000000f1';
    await record([event('ticketing.ticket-assigned', { ticketId: TICKET_A }, later)]); // replica 1, same millisecond
    await record([event('ticketing.internal-note-added', { ticketId: TICKET_A, messageId: ids.next() }, earlier)]); // replica 2, a smaller id

    expect(await sequenceOf(later)).toEqual({ [TICKET_A]: 1 });
    expect(await sequenceOf(earlier)).toEqual({ [TICKET_A]: 2 });
  });

  it('gives an event of several tickets the next number of each one, and keeps each ticket and tenant apart', async () => {
    const first = ids.next();
    const taken = ids.next();
    const other = ids.next();
    await record([event('ticketing.ticket-assigned', { ticketId: TICKET_A }, first)]);
    await record([event('escalations.escalation-taken', { escalationId: ids.next(), ticketIds: [TICKET_A, TICKET_B] }, taken)]);
    await record([event('ticketing.ticket-assigned', { ticketId: TICKET_A }, other, OTHER_TENANT_ID)], OTHER_TENANT_ID);

    expect(await sequenceOf(taken)).toEqual({ [TICKET_A]: 2, [TICKET_B]: 1 });
    expect(await sequenceOf(other)).toEqual({ [TICKET_A]: 1 });
  });

  it('numbers the events of one save in the order the aggregate recorded them', async () => {
    const [one, two] = [ids.next(), ids.next()];
    const thingId = ids.next();
    expectOk(
      await tenants.run(TEST_TENANT_ID, () =>
        writer.save(new TenantScopedCollection(things, tenants), {
          aggregateType: 'Thing',
          id: thingId,
          expectedVersion: 0,
          document: { _id: toBinary(thingId) },
          events: [event('ticketing.ticket-assigned', { ticketId: TICKET_A }, one), event('ticketing.internal-note-added', { ticketId: TICKET_A, messageId: ids.next() }, two)],
        }),
      ),
    );

    expect([await sequenceOf(one), await sequenceOf(two)]).toEqual([{ [TICKET_A]: 1 }, { [TICKET_A]: 2 }]);
  });

  it('takes no number for an event that rolled back, so the next one leaves no gap', async () => {
    const rolledBack = ids.next();
    await tenants.run(TEST_TENANT_ID, () =>
      runner.run(async () => {
        await writer.record([event('ticketing.ticket-assigned', { ticketId: TICKET_A }, rolledBack)]);
        return Err('changed my mind');
      }),
    );
    const kept = ids.next();
    await record([event('ticketing.ticket-assigned', { ticketId: TICKET_A }, kept)]);

    expect(await outbox.exists({ _id: toBinary(rolledBack) })).toBeNull();
    expect(await sequenceOf(kept)).toEqual({ [TICKET_A]: 1 });
  });

  it('gives concurrent records of one ticket distinct numbers, one after another', async () => {
    const events = Array.from({ length: 6 }, () => ids.next());
    await Promise.all(events.map((id) => record([event('ticketing.ticket-assigned', { ticketId: TICKET_A }, id)])));

    const numbers = await Promise.all(events.map(async (id) => (await sequenceOf(id))?.[TICKET_A]));
    expect(numbers.sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  // ADR-0067 §8: linking and unlinking are facts of the one ticket they name, numbered like the others.
  it('numbers linking and unlinking a ticket in that ticket only', async () => {
    const linked = ids.next();
    const unlinked = ids.next();
    const link = { escalationId: ids.next(), ticketId: TICKET_B, windowKey: ids.next(), teamId: ids.next() };
    await record([event('ticketing.ticket-assigned', { ticketId: TICKET_B }, ids.next())]);
    await record([event('escalations.ticket-linked', link, linked)]);
    await record([event('escalations.ticket-unlinked', link, unlinked)]);

    expect(await sequenceOf(linked)).toEqual({ [TICKET_B]: 2 });
    expect(await sequenceOf(unlinked)).toEqual({ [TICKET_B]: 3 });
  });

  it('numbers only the events a ticket thread tells', async () => {
    const viewed = ids.next();
    await record([event('ticketing.ticket-viewed', { ticketId: TICKET_A }, viewed)]);

    expect(await sequenceOf(viewed)).toBeUndefined();
    expect(await counters.countDocuments()).toBe(0);
  });
});
