import { Schema } from 'mongoose';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { AggregateRoot } from '../../../kernel/aggregate-root.js';
import { DefaultDomainContextFactory } from '../../../kernel/domain-context.js';
import { ConcurrencyError } from '../../../kernel/domain-error.js';
import { eventOf } from '../../../kernel/event-factory.js';
import { Err, Ok } from '../../../kernel/result.js';
import type { Result } from '../../../kernel/result.js';
import { AggregateWriter } from '../aggregate-writer.js';
import type { VersionedDoc } from '../aggregate-writer.js';
import { EventSchemaRegistry, InvalidEventPayloadError } from '../event-schema-registry.js';
import { MongoTransactionRunner } from '../mongo-transaction-runner.js';
import { OutboxMapper } from '../outbox.mapper.js';
import { OutboxSchema } from '../outbox.schema.js';
import type { OutboxDoc } from '../outbox.schema.js';
import { fromBinary, toBinary } from '../uuid-binary.js';
import type { Binary } from '../uuid-binary.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { TenantId } from '../../../kernel/tenant-id.js';
import { TenantContext, TenantContextError } from '../../tenancy/tenant-context.js';
import { TenantIsolationError, TenantScopedCollection } from '../tenant-scoped-collection.js';

interface ThingDoc extends VersionedDoc {
  name: string;
}

interface TenantThingDoc extends ThingDoc {
  tenantId: Binary;
}

/** An aggregate with a second unique index (like a ticket number): a violation of it is not a stale write. */
class Slot extends AggregateRoot<string> {
  constructor(id: string, version: number) {
    super(id, version);
  }
  touch(name: string, ctx: Parameters<typeof eventOf>[3]): void {
    this.record(eventOf('sample.created', { type: 'Thing', id: this.id, productId: null }, { name }, ctx));
  }
}

describe('AggregateWriter', () => {
  let db: TestDatabase;
  let things: Model<ThingDoc>;
  let slots: Model<ThingDoc>;
  let outbox: Model<OutboxDoc>;
  let writer: AggregateWriter;
  /** The writer as the app wires it: with the tenant context, so a write of another tenant's events fails closed. */
  let checked: AggregateWriter;
  const tenants = new TenantContext();
  let runner: MongoTransactionRunner;
  const ids = new FakeIdGenerator();
  const ctx = new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

  beforeAll(async () => {
    db = await openTestDatabase();
    things = db.connection.model<ThingDoc>(
      'Thing',
      new Schema<ThingDoc>({ _id: Schema.Types.UUID, version: Number, name: String }, { collection: 'things', versionKey: false }),
    );
    slots = db.connection.model<ThingDoc>(
      'Slot',
      new Schema<ThingDoc>({ _id: Schema.Types.UUID, version: Number, name: { type: String, unique: true } }, { collection: 'slots', versionKey: false }),
    );
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([things.init(), slots.init(), outbox.init()]);
    const registry = new EventSchemaRegistry();
    registry.register('sample.created', z.strictObject({ name: z.string() }));
    runner = new MongoTransactionRunner(db.connection);
    writer = new AggregateWriter(runner, outbox, new OutboxMapper(registry));
    checked = new AggregateWriter(runner, outbox, new OutboxMapper(registry), tenants);
  });
  afterAll(async () => {
    await db.close();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  beforeEach(async () => {
    await Promise.all([things.deleteMany({}), slots.deleteMany({}), outbox.deleteMany({})]);
  });

  const thingId = ids.next();
  const created = (name = 'one') => eventOf('sample.created', { type: 'Thing', id: thingId, productId: null }, { name }, ctx);
  const save = (expectedVersion: number, name: string, events = [created(name)], id = thingId) =>
    writer.save(things, { aggregateType: 'Thing', id, expectedVersion, document: { _id: toBinary(id), name }, events });
  const stored = () => things.findById(toBinary(thingId)).lean();

  it('inserts a new aggregate at version 1 together with its events', async () => {
    expectOk(await save(0, 'one'));
    expect(await stored()).toMatchObject({ name: 'one', version: 1 });
    const rows = await outbox.find().lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: 'sample.created', aggregateVersion: 1, status: 'pending', payload: { name: 'one' } });
    expect(fromBinary(rows[0]!.aggregateId)).toBe(thingId);
  });

  it('updates with the expected version, bumps it and stamps the events with the new version', async () => {
    expectOk(await save(0, 'one'));
    expectOk(await save(1, 'two'));
    expect(await stored()).toMatchObject({ name: 'two', version: 2 });
    const versions = (await outbox.find().lean()).map((r) => r.aggregateVersion).sort();
    expect(versions).toEqual([1, 2]);
  });

  it('stores only the aggregate when it recorded no events', async () => {
    expectOk(await save(0, 'one', []));
    expect(await outbox.countDocuments()).toBe(0);
    expect(await stored()).toMatchObject({ version: 1 });
  });

  it('returns Err(ConcurrencyError) on a stale version and writes neither the aggregate nor events', async () => {
    expectOk(await save(0, 'one'));
    const error = expectErr(await save(0, 'stale'), ConcurrencyError);
    expect(error.code).toBe('CONCURRENT_MODIFICATION');
    expectErr(await save(5, 'ahead'), ConcurrencyError);
    expect(await stored()).toMatchObject({ name: 'one', version: 1 });
    expect(await outbox.countDocuments()).toBe(1);
  });

  it('answers a concurrent insert of the same id with Err(ConcurrencyError), not with a driver fault', async () => {
    expectOk(await save(0, 'one'));
    expectErr(await save(0, 'again', [created('again')]), ConcurrencyError);
    expect(await outbox.countDocuments()).toBe(1);
  });

  it('does not mistake a violation of another unique index for a concurrency conflict: it stays a fault', async () => {
    const first = ids.next();
    const second = ids.next();
    const slot = (id: string, name: string) => writer.save(slots, { aggregateType: 'Thing', id, expectedVersion: 0, document: { _id: toBinary(id), name }, events: [] });
    expectOk(await slot(first, 'taken'));
    // Different id, same unique name: retrying or reloading cannot fix it, so it is not Err(ConcurrencyError).
    await expect(slot(second, 'taken')).rejects.toMatchObject({ code: 11000, keyPattern: { name: 1 } });
    expect(await slots.countDocuments()).toBe(1);
    expectErr(await slot(first, 'taken'), ConcurrencyError); // the same id still is one
  });

  it('stores neither the aggregate nor events when an event insert fails', async () => {
    const duplicated = created('one');
    await expect(save(0, 'one', [duplicated, duplicated])).rejects.toThrow(); // same event id twice
    expect(await stored()).toBeNull();
    expect(await outbox.countDocuments()).toBe(0);
  });

  it('refuses a payload that breaks its contract before opening a transaction', async () => {
    const bad = { ...created('one'), payload: { name: 'one', extra: 'canary@example.test' } };
    await expect(save(0, 'one', [bad])).rejects.toThrow(InvalidEventPayloadError);
    expect(await stored()).toBeNull();
    expect(await outbox.countDocuments()).toBe(0);
  });

  it('joins an enclosing unit of work: a later Err rolls back what was already saved', async () => {
    const otherId = ids.next();
    const result = await runner.run(async (): Promise<Result<void, ConcurrencyError>> => {
      const first = await save(0, 'one');
      if (first.isErr()) return first;
      const second = await save(3, 'bad', [created('bad')], otherId); // never persisted: stale
      if (second.isErr()) return second;
      return Ok(undefined);
    });
    expectErr(result, ConcurrencyError);
    expect(await stored()).toBeNull();
    expect(await outbox.countDocuments()).toBe(0);
  });

  it('lets exactly one of two concurrent writers win', async () => {
    expectOk(await save(0, 'base'));
    const outcomes = await Promise.all([save(1, 'a', [created('a')]), save(1, 'b', [created('b')])]);
    expect(outcomes.filter((o) => o.isOk())).toHaveLength(1);
    expect(await outbox.countDocuments()).toBe(2); // base + the winner
    expect((await stored())?.version).toBe(2);
  });

  it('keeps ids as BSON UUID (binary subtype 4), never strings', async () => {
    expectOk(await save(0, 'one'));
    const raw = await db.connection.collection('outbox').findOne({});
    expect((raw?._id as unknown as Binary).sub_type).toBe(4);
    expect((raw?.aggregateId as unknown as Binary).sub_type).toBe(4);
    const rawThing = await db.connection.collection('things').findOne({});
    expect((rawThing?._id as unknown as Binary).sub_type).toBe(4);
  });

  // Facts that changed no aggregate (a person was let in by the token exchange): recorded straight to the outbox, so the audit trail can keep them (ADR-0021).
  describe('record (events that changed no aggregate)', () => {
    it('writes the events as pending rows with version 0, validated against their contracts, ordered as given', async () => {
      const [a, b] = [created('first'), created('second')];
      await writer.record([a, b]);
      const rows = await outbox.find().sort({ occurredAt: 1 }).lean();
      expect(rows.map((r) => [fromBinary(r._id), r.type, r.aggregateVersion, r.status, r.payload])).toEqual([
        [a.id, 'sample.created', 0, 'pending', { name: 'first' }],
        [b.id, 'sample.created', 0, 'pending', { name: 'second' }],
      ]);
      expect((rows[0]?._id as unknown as Binary).sub_type).toBe(4); // ids are BSON UUIDs, as everywhere
    });

    it('writes nothing for no events', async () => {
      await writer.record([]);
      expect(await outbox.countDocuments()).toBe(0);
    });

    it('refuses a payload that breaks its contract before anything is written: personal data cannot be recorded', async () => {
      const ok = created('fine');
      const bad = { ...created('bad'), payload: { name: 'bad', email: 'canary@example.test' } };
      await expect(writer.record([ok, bad])).rejects.toThrow(InvalidEventPayloadError);
      expect(await outbox.countDocuments()).toBe(0); // not even the valid one
    });

    it('joins the unit of work it is called in: an Err rolls the events back with the rest', async () => {
      const result = await runner.run(async (): Promise<Result<void, ConcurrencyError>> => {
        await writer.record([created('inside')]);
        return Err(new ConcurrencyError('Thing', thingId));
      });
      expectErr(result, ConcurrencyError);
      expect(await outbox.countDocuments()).toBe(0);
    });

    it('is written with the aggregate it is recorded beside, or not at all', async () => {
      const ok = await runner.run(async (): Promise<Result<void, ConcurrencyError>> => {
        const saved = await save(0, 'one');
        if (saved.isErr()) return saved;
        await writer.record([created('beside')]);
        return Ok(undefined);
      });
      expectOk(ok);
      expect(await outbox.countDocuments()).toBe(2);
    });
  });

  describe('saveAggregate (events are acknowledged after the commit, not pulled before it)', () => {
    const slotSpec = (slot: Slot, name = 'one') => ({ aggregateType: 'Thing', document: { _id: toBinary(slot.id), name } });
    const recorded = (name: string) => {
      const slot = new Slot(thingId, 0);
      slot.touch(name, ctx);
      return slot;
    };

    it('persists the recorded events and then forgets them', async () => {
      const slot = recorded('one');
      expectOk(await writer.saveAggregate(things, slot, slotSpec(slot)));
      expect(await outbox.countDocuments()).toBe(1);
      expect(slot.peekEvents()).toEqual([]);
    });

    it('keeps the events on the aggregate when the save returns Err, so nothing is lost', async () => {
      expectOk(await save(0, 'one'));
      const stale = recorded('stale'); // loaded at version 0, but the stored one is 1
      expectErr(await writer.saveAggregate(things, stale, slotSpec(stale, 'stale')), ConcurrencyError);
      expect(stale.peekEvents()).toHaveLength(1);
    });

    it('inside an outer unit of work keeps the events until the OUTER commit, so an outer rollback loses none', async () => {
      const slot = recorded('one');
      const rolledBack = await runner.run(async (): Promise<Result<void, ConcurrencyError>> => {
        expectOk(await writer.saveAggregate(things, slot, slotSpec(slot)));
        expect(slot.peekEvents()).toHaveLength(1); // the outer transaction has not committed yet
        return Err(new ConcurrencyError('Thing', 'later step failed'));
      });
      expectErr(rolledBack, ConcurrencyError);
      expect(await outbox.countDocuments()).toBe(0);
      expect(slot.peekEvents()).toHaveLength(1);

      expectOk(await runner.run(async () => writer.saveAggregate(things, slot, slotSpec(slot)))); // the retry works
      expect(slot.peekEvents()).toEqual([]);
    });

    it('keeps the events on the aggregate when the save throws', async () => {
      const slot = recorded('one');
      const failing = { aggregateType: 'Thing', document: { _id: toBinary(thingId), name: 'one' } };
      const fault = new Error('mongo down');
      vi.spyOn(runner, 'run').mockRejectedValueOnce(fault);
      await expect(writer.saveAggregate(things, slot, failing)).rejects.toBe(fault);
      expect(slot.peekEvents()).toHaveLength(1);
      expectOk(await writer.saveAggregate(things, slot, failing)); // the retry still carries the event
      expect(await outbox.countDocuments()).toBe(1);
    });
  });

  describe('over a tenant-scoped collection (ADR-0030)', () => {
    let tenantThings: Model<TenantThingDoc>;
    let scoped: TenantScopedCollection<TenantThingDoc>;
    const stored = () => tenantThings.findById(toBinary(thingId)).lean<TenantThingDoc>();
    beforeAll(async () => {
      tenantThings = db.connection.model<TenantThingDoc>(
        'TenantThing',
        new Schema<TenantThingDoc>({ _id: Schema.Types.UUID, version: Number, name: String, tenantId: Schema.Types.UUID }, { collection: 'tenant_things', versionKey: false }),
      );
      await tenantThings.init();
      scoped = new TenantScopedCollection(tenantThings, tenants);
    });
    beforeEach(async () => {
      await tenantThings.deleteMany({});
    });
    /** An event recorded by an actor of `tenantId`, as a use case running in that tenant records it. */
    const createdIn = (tenantId: TenantId, name: string) =>
      eventOf('sample.created', { type: 'Thing', id: thingId, productId: null }, { name }, new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'SYSTEM', tenantId, reason: 'test' } }));
    const saveIn = (tenantId: TenantId, expectedVersion: number, name: string, eventsOf: TenantId = tenantId) =>
      tenants.run(tenantId, () => writer.save(scoped, { aggregateType: 'Thing', id: thingId, expectedVersion, document: { _id: toBinary(thingId), name }, events: [createdIn(eventsOf, name)] }));

    it('stamps the tenant of the context on a new aggregate and updates it only inside that tenant', async () => {
      expectOk(await saveIn(TEST_TENANT_ID, 0, 'one'));
      expect(fromBinary((await stored())?.tenantId as Binary)).toBe(TEST_TENANT_ID);
      expectErr(await saveIn(OTHER_TENANT_ID, 1, 'stolen'), ConcurrencyError); // another tenant matches nothing: a stale write, and no event
      expectErr(await saveIn(OTHER_TENANT_ID, 0, 'stolen'), ConcurrencyError); // nor can it create the same id again
      expect(await stored()).toMatchObject({ name: 'one', version: 1 });
      expect(await outbox.countDocuments()).toBe(1);
      expectOk(await saveIn(TEST_TENANT_ID, 1, 'two'));
      expect(await stored()).toMatchObject({ name: 'two', version: 2 });
    });

    it('fails closed when the events belong to another tenant than the context: an actor of A writing inside B writes nothing', async () => {
      await expect(saveIn(OTHER_TENANT_ID, 0, 'smuggled', TEST_TENANT_ID)).rejects.toThrow(TenantIsolationError);
      expectOk(await saveIn(TEST_TENANT_ID, 0, 'one'));
      await expect(saveIn(TEST_TENANT_ID, 1, 'smuggled', OTHER_TENANT_ID)).rejects.toThrow(TenantIsolationError);
      expect(await stored()).toMatchObject({ name: 'one', version: 1 });
      expect(await outbox.countDocuments()).toBe(1);
    });

    it('fails closed: without a tenant in context nothing is written', async () => {
      await expect(writer.save(scoped, { aggregateType: 'Thing', id: thingId, expectedVersion: 0, document: { _id: toBinary(thingId), name: 'one' }, events: [created()] })).rejects.toThrow(TenantContextError);
      expect(await tenantThings.countDocuments()).toBe(0);
      expect(await outbox.countDocuments()).toBe(0);
    });

    it('records events that changed no aggregate only inside their own tenant, and fails closed without one', async () => {
      await expect(tenants.run(OTHER_TENANT_ID, () => checked.record([createdIn(TEST_TENANT_ID, 'smuggled')]))).rejects.toThrow(TenantIsolationError);
      await expect(checked.record([createdIn(TEST_TENANT_ID, 'nowhere')])).rejects.toThrow(TenantContextError);
      expect(await outbox.countDocuments()).toBe(0);
      await tenants.run(TEST_TENANT_ID, () => checked.record([createdIn(TEST_TENANT_ID, 'one')]));
      expect(await outbox.countDocuments()).toBe(1);
    });
  });
});
