import { bulletinsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OTHER_TENANT_ID, scoped, TEST_TENANT_ID, testTenants } from '../../../../../test/support/tenant.js';
import { directoryModelsOf } from '../../../../shared/infrastructure/directory/directory.schema.js';
import type { DirectoryModels } from '../../../../shared/infrastructure/directory/directory.schema.js';
import { MongoGlobalDirectory } from '../../../../shared/infrastructure/directory/mongo-global-directory.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { MonitoringConnection } from '../../../domain/monitoring-connection.js';
import { MongoMonitoringConnectionStore } from '../mongo-monitoring-connection.store.js';
import { MonitoringConnectionSchema } from '../monitoring-connection.schema.js';
import type { MonitoringConnectionDoc } from '../monitoring-connection.schema.js';
import { monitoringConnectionStoreContract } from './monitoring-connection.store.contract.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';

describe('the Mongo store of the connections with the monitoring', () => {
  let db: TestDatabase;
  let docs: Model<MonitoringConnectionDoc>;
  let outbox: Model<OutboxDoc>;
  let models: DirectoryModels;
  let directory: MongoGlobalDirectory;
  let store: MongoMonitoringConnectionStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<MonitoringConnectionDoc>('MonitoringConnection', MonitoringConnectionSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    models = directoryModelsOf(db.connection);
    await Promise.all([docs.init(), outbox.init(), models.monitoringKeys.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(bulletinsEventSchemas)) schemas.register(type, schema); // the real contracts
    directory = new MongoGlobalDirectory(models, db.connection, testTenants);
    store = new MongoMonitoringConnectionStore(scoped(docs), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)), directory);
  });
  afterAll(async () => {
    await db.close();
  });

  const reset = async () => void (await Promise.all([docs.deleteMany({}), outbox.deleteMany({}), models.monitoringKeys.deleteMany({})]));

  monitoringConnectionStoreContract(() => Promise.resolve({ store, reset, events: async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => row.type) }));

  describe('where a key is found before its organization is known (ADR-0030 §3)', () => {
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const ctx = () => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [] } });
    const [FIRST, SECOND] = [{ prefix: 'a'.repeat(16), secretHash: 'a1'.repeat(32) }, { prefix: 'b'.repeat(16), secretHash: 'b1'.repeat(32) }];
    const aConnection = (key = FIRST) => MonitoringConnection.create({ tool: 'NEW_RELIC', name: 'New Relic', key, createdBy: ADA }, ctx()).unwrap();
    const tenantOf = async (hash: string) => (await directory.tenantOfMonitoringKey(hash)).unwrapOr(OTHER_TENANT_ID);

    it('records each key with the connection that has it, and keeps the previous one', async () => {
      await reset();
      const connection = aConnection();
      await store.save(connection);
      expect([await tenantOf(FIRST.secretHash), await tenantOf(SECOND.secretHash)]).toEqual([TEST_TENANT_ID, OTHER_TENANT_ID]);
      const stored = (await store.findById(connection.id)).unwrap();
      stored.rotateKey(SECOND, ctx()).unwrap();
      await store.save(stored);
      expect([await tenantOf(FIRST.secretHash), await tenantOf(SECOND.secretHash)]).toEqual([TEST_TENANT_ID, TEST_TENANT_ID]);
    });

    it('records nothing for a write that is refused', async () => {
      await reset();
      const connection = aConnection();
      await store.save(connection);
      const [one, stale] = [(await store.findById(connection.id)).unwrap(), (await store.findById(connection.id)).unwrap()];
      one.change({ name: 'Renamed' }, ctx()).unwrap();
      await store.save(one);
      stale.rotateKey(SECOND, ctx()).unwrap();
      expect((await store.save(stale)).isErr()).toBe(true);
      expect(await tenantOf(SECOND.secretHash)).toBe(OTHER_TENANT_ID);
    });
  });
});
