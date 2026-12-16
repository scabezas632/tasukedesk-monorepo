import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { CONTRACT_EVENT_TYPE, eventRecorderContract } from '../../../../../test/support/event-recorder.contract.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../kernel/domain-context.js';
import { eventOf } from '../../../kernel/event-factory.js';
import { Ok } from '../../../kernel/result.js';
import type { Result } from '../../../kernel/result.js';
import { AggregateWriter } from '../aggregate-writer.js';
import { EventSchemaRegistry } from '../event-schema-registry.js';
import { MongoTransactionRunner } from '../mongo-transaction-runner.js';
import { OutboxMapper } from '../outbox.mapper.js';
import { OutboxSchema } from '../outbox.schema.js';
import type { OutboxDoc } from '../outbox.schema.js';
import { fromBinary } from '../uuid-binary.js';

describe('AggregateWriter as the EventRecorder (outbox, ADR-0075)', () => {
  let db: TestDatabase;
  let outbox: Model<OutboxDoc>;
  let runner: MongoTransactionRunner;
  let writer: AggregateWriter;

  beforeAll(async () => {
    db = await openTestDatabase();
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await outbox.init();
    const registry = new EventSchemaRegistry();
    registry.register(CONTRACT_EVENT_TYPE, z.strictObject({ name: z.string() }));
    runner = new MongoTransactionRunner(db.connection);
    writer = new AggregateWriter(runner, outbox, new OutboxMapper(registry));
  });
  afterAll(async () => {
    await db.close();
  });

  eventRecorderContract(() =>
    Promise.resolve({
      recorder: writer,
      recordedIds: async () => (await outbox.find().sort({ _id: 1 }).lean()).map((row) => fromBinary(row._id)),
      reset: async () => {
        await outbox.deleteMany({});
      },
    }),
  );

  describe('the outbox rows and their index', () => {
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const fact = (name: string) => eventOf(CONTRACT_EVENT_TYPE, { type: 'Thing', id: '00000000-0000-7000-8000-0000000000f1', productId: null }, { name }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));

    it('stores the MCP client of the agent on the row\'s actor and no key for an actor without one (ADR-0156 §11)', async () => {
      await outbox.deleteMany({});
      const agent = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'agent-1', tenantAdmin: false, memberships: [], teamIds: [] } as const;
      const aggregate = { type: 'Thing', id: '00000000-0000-7000-8000-0000000000f1', productId: null };
      await writer.record([
        eventOf(CONTRACT_EVENT_TYPE, aggregate, { name: 'via' }, contexts.create({ actor: { ...agent, viaMcpClient: 'cursor' } })),
        eventOf(CONTRACT_EVENT_TYPE, aggregate, { name: 'plain' }, contexts.create({ actor: agent })),
      ]);
      const rows = await outbox.find().sort({ _id: 1 }).lean();
      expect(rows.map((row) => row.actor)).toEqual([{ type: 'AGENT', id: 'agent-1', viaMcpClient: 'cursor' }, { type: 'AGENT', id: 'agent-1' }]);
    });

    it('keeps the key on its row only, under a unique index of the tenant that only rows with a key enter (existing rows build it as they are)', async () => {
      await outbox.deleteMany({});
      await writer.record([fact('keyed')], { dedupeKey: 'notice:1' });
      await writer.record([fact('free'), fact('free too')]);
      const rows = await outbox.find().sort({ _id: 1 }).lean();
      expect(rows.map((row) => row.dedupeKey)).toEqual(['notice:1', undefined, undefined]);
      expect(rows.map((row) => Object.hasOwn(row, 'dedupeKey'))).toEqual([true, false, false]);
      const index = (await outbox.collection.indexes()).find((candidate) => JSON.stringify(candidate.key) === '{"tenantId":1,"dedupeKey":1}');
      expect(index).toMatchObject({ unique: true, partialFilterExpression: { dedupeKey: { $exists: true } } });
    });

    it('skips a recorded key inside an enclosing unit of work without aborting it: the rest of its writes commit', async () => {
      await outbox.deleteMany({});
      const first = fact('first');
      await writer.record([first], { dedupeKey: 'notice:1' });
      const beside = fact('beside');
      const result = await runner.run(async (): Promise<Result<void, never>> => {
        await writer.record([fact('retry')], { dedupeKey: 'notice:1' });
        await writer.record([beside]);
        return Ok(undefined);
      });
      expectOk(result);
      expect((await outbox.find().sort({ _id: 1 }).lean()).map((row) => fromBinary(row._id))).toEqual([first.id, beside.id]);
    });

    it('records a key once even when two recordings race, and the loser resolves quietly', async () => {
      await outbox.deleteMany({});
      const outcomes = await Promise.allSettled([writer.record([fact('a')], { dedupeKey: 'notice:race' }), writer.record([fact('b')], { dedupeKey: 'notice:race' })]);
      expect(outcomes.map((outcome) => outcome.status)).toEqual(['fulfilled', 'fulfilled']);
      expect(await outbox.countDocuments({ dedupeKey: 'notice:race' })).toBe(1);
    });
  });
});
