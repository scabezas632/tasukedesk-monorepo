import { bulletinsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { UnlimitedRateLimiter } from '../../../../../test/fakes/fake-rate-limiter.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ReceiveMonitoringSignal } from '../../../application/receive-monitoring-signal.js';
import { MonitoringConnection } from '../../../domain/monitoring-connection.js';
import { receivedSignal } from '../../../domain/monitoring-signal.js';
import { MongoMonitoringConnectionStore } from '../mongo-monitoring-connection.store.js';
import { MongoMonitoringSignalStore } from '../mongo-monitoring-signal.store.js';
import { MonitoringConnectionSchema } from '../monitoring-connection.schema.js';
import type { MonitoringConnectionDoc } from '../monitoring-connection.schema.js';
import { MonitoringSignalSchema } from '../monitoring-signal.schema.js';
import type { MonitoringSignalDoc } from '../monitoring-signal.schema.js';
import { monitoringSignalStoreContract } from './monitoring-signal.store.contract.js';

describe('the Mongo store of the signals of the monitoring', () => {
  let db: TestDatabase;
  let docs: Model<MonitoringSignalDoc>;
  let connectionDocs: Model<MonitoringConnectionDoc>;
  let signals: MongoMonitoringSignalStore;
  let connections: MongoMonitoringConnectionStore;
  let unitOfWork: MongoTransactionRunner;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<MonitoringSignalDoc>('MonitoringSignal', MonitoringSignalSchema);
    connectionDocs = db.connection.model<MonitoringConnectionDoc>('MonitoringConnection', MonitoringConnectionSchema);
    const outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([docs.init(), connectionDocs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(bulletinsEventSchemas)) schemas.register(type, schema);
    unitOfWork = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    connections = new MongoMonitoringConnectionStore(scoped(connectionDocs), writer, { recordMonitoringKey: () => Promise.resolve() });
    signals = new MongoMonitoringSignalStore(scoped(docs), scoped(connectionDocs));
  });
  afterAll(async () => {
    await db.close();
  });

  const reset = async () => void (await Promise.all([docs.deleteMany({}), connectionDocs.deleteMany({})]));

  monitoringSignalStoreContract(() => Promise.resolve({ signals, connections, reset }));

  // A tool that is told of a fault sends its signal again: half of it kept would be there twice, or never worked.
  it('keeps a signal and the work it leaves, or neither', async () => {
    await reset();
    const contexts = new DefaultDomainContextFactory(new FakeClock(TTL_SAFE_EPOCH), new FakeIdGenerator());
    const by = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } as const;
    const key = { prefix: 'a'.repeat(16), secretHash: 'a1'.repeat(32) };
    const connection = MonitoringConnection.create({ tool: 'NEW_RELIC', name: 'New Relic', key, createdBy: '019a0000-0000-7000-8000-0000000000f1' }, contexts.create({ actor: by })).unwrap();
    await connections.save(connection);
    let failing = true;
    const receive = new ReceiveMonitoringSignal({
      connections,
      messages: { read: () => ({ alert: { hash: 'a1'.repeat(32), shown: 'g' }, word: 'firing', services: ['a'] }) },
      signals,
      scheduler: { schedule: () => (failing ? Promise.reject(new Error('the store of the tasks is down')) : Promise.resolve({ id: 'task', created: true })) },
      pace: new UnlimitedRateLimiter(),
      unitOfWork,
      contexts,
    });
    const arrives = () => receive.execute({ actor: { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'MONITORING', connectionId: connection.id }, message: new Uint8Array() });
    const kept = async () => [await docs.countDocuments(), (await connections.find(connection.id)).unwrap().lastSignalAt !== null];
    await expect(arrives()).rejects.toThrow('the store of the tasks is down');
    expect(await kept()).toEqual([0, false]);
    failing = false;
    expect((await arrives()).isOk()).toBe(true);
    expect(await kept()).toEqual([1, true]);
  });

  it('forgets a signal after seven days', async () => {
    const indexes = (await docs.collection.indexes()) as Array<{ key: Record<string, number>; expireAfterSeconds?: number }>;
    expect(indexes.filter((index) => index.expireAfterSeconds !== undefined).map((index) => [index.key, index.expireAfterSeconds])).toEqual([[{ receivedAt: 1 }, 604_800]]);
  });

  it('reads a page of all, a page of the ignored ones and their count, each by an index of the connection', async () => {
    await reset();
    const [clock, mine] = [new FakeClock(TTL_SAFE_EPOCH), '019a0000-0000-7000-8000-0000000000c1'];
    const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    for (let i = 0; i < 300; i += 1) {
      clock.advance({ minutes: 1 });
      const connectionId = i % 10 === 0 ? mine : '019a0000-0000-7000-8000-0000000000c2';
      await signals.record(receivedSignal(connectionId, i % 3 === 0 ? undefined : { alert: { hash: 'a1'.repeat(32), shown: 'g' }, word: 'firing', services: ['a'] }, ctx()));
    }
    /** How many times each index was used so far, by its fields. */
    const uses = async () =>
      new Map(
        (await docs.collection.aggregate<{ key: object; accesses: { ops: number | bigint }; spec: { partialFilterExpression?: object } }>([{ $indexStats: {} }]).toArray()).map(({ key, accesses, spec }) => [
          `${Object.keys(key).join(' ')}${spec.partialFilterExpression === undefined ? '' : ', ignored only'}`,
          Number(accesses.ops),
        ]),
      );
    const usedBy = async (work: () => Promise<unknown>): Promise<string[]> => {
      const before = await uses();
      await work();
      return [...(await uses())].filter(([index, ops]) => ops > (before.get(index) ?? 0)).map(([index]) => index);
    };
    expect(await usedBy(() => signals.page({ connectionId: mine, ignoredOnly: false, limit: 26 }))).toEqual(['tenantId connectionId _id']);
    expect(await usedBy(() => signals.page({ connectionId: mine, ignoredOnly: true, limit: 26 }))).toEqual(['tenantId connectionId _id, ignored only']);
    expect(await usedBy(() => signals.ignoredSince(new Date(clock.now().getTime() - 3_600_000), [mine]))).toEqual(['tenantId connectionId receivedAt, ignored only']);
  });
});
