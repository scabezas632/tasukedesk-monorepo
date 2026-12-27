import { bulletinsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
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
import { MonitoredService } from '../../../domain/monitored-service.js';
import { MongoMonitoredServiceStore } from '../mongo-monitored-service.store.js';
import { MonitoredServiceSchema } from '../monitored-service.schema.js';
import type { MonitoredServiceDoc } from '../monitored-service.schema.js';
import { monitoredServiceStoreContract } from './monitored-service.store.contract.js';

describe('the Mongo store of the services of the monitoring', () => {
  let db: TestDatabase;
  let docs: Model<MonitoredServiceDoc>;
  let outbox: Model<OutboxDoc>;
  let store: MongoMonitoredServiceStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<MonitoredServiceDoc>('MonitoredService', MonitoredServiceSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([docs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(bulletinsEventSchemas)) schemas.register(type, schema); // the real contracts
    store = new MongoMonitoredServiceStore(scoped(docs), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });

  const reset = async () => void (await Promise.all([docs.deleteMany({}), outbox.deleteMany({})]));

  monitoredServiceStoreContract(() => Promise.resolve({ store, reset, events: async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => row.type) }));

  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const arrived = (name: string) => MonitoredService.arrived(name, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));

  it('keeps one of several that alerts bring at the same time', async () => {
    await reset();
    await Promise.all(Array.from({ length: 12 }, (_, i) => store.keepArrived(arrived(i % 2 === 0 ? 'auth-api' : 'Auth-API'))));
    expect(await store.count()).toBe(1);
  });

  it('finds those of an alert and lists them all by the index of their names', async () => {
    await reset();
    for (let i = 0; i < 200; i += 1) await store.keepArrived(arrived(`service-${i}`));
    /** The indexes that were used while `work` ran. */
    const usedBy = async (work: () => Promise<unknown>): Promise<string[]> => {
      const uses = async () =>
        new Map((await docs.collection.aggregate<{ key: object; accesses: { ops: number | bigint } }>([{ $indexStats: {} }]).toArray()).map(({ key, accesses }) => [Object.keys(key).join(' '), Number(accesses.ops)]));
      const before = await uses();
      await work();
      return [...(await uses())].filter(([index, ops]) => ops > (before.get(index) ?? 0)).map(([index]) => index);
    };
    for (const work of [() => store.findByNames(['service-7']), () => store.list(), () => store.recordAlert(['service-7'], { at: new Date(), connectionId: '019a0000-0000-7000-8000-0000000000b1' })]) {
      expect(await usedBy(work)).toEqual(['tenantId key']);
    }
  });
});
