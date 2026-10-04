import { Schema } from 'mongoose';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../kernel/domain-context.js';
import { ConcurrencyError } from '../../../kernel/domain-error.js';
import { eventOf } from '../../../kernel/event-factory.js';
import { Ok } from '../../../kernel/result.js';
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

interface ThingDoc extends VersionedDoc {
  name: string;
}

describe('AggregateWriter', () => {
  let db: TestDatabase;
  let things: Model<ThingDoc>;
  let outbox: Model<OutboxDoc>;
  let writer: AggregateWriter;
  let runner: MongoTransactionRunner;
  const ids = new FakeIdGenerator();
  const ctx = new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'SYSTEM', reason: 'test' } });

  beforeAll(async () => {
    db = await openTestDatabase();
    things = db.connection.model<ThingDoc>(
      'Thing',
      new Schema<ThingDoc>({ _id: Schema.Types.UUID, version: Number, name: String }, { collection: 'things', versionKey: false }),
    );
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([things.init(), outbox.init()]);
    const registry = new EventSchemaRegistry();
    registry.register('sample.created', z.strictObject({ name: z.string() }));
    runner = new MongoTransactionRunner(db.connection);
    writer = new AggregateWriter(runner, outbox, new OutboxMapper(registry));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([things.deleteMany({}), outbox.deleteMany({})]);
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
});
