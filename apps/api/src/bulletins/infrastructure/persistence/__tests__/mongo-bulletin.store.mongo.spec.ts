import { bulletinsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryBulletinCompanies } from '../../../../../test/in-memory/in-memory-bulletin-companies.js';
import { InMemoryMonitoredServiceStore } from '../../../../../test/in-memory/in-memory-monitored-service.store.js';
import { InMemoryMonitoringAlertStore } from '../../../../../test/in-memory/in-memory-monitoring-alert.store.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { BulletinPolicy } from '../../../application/bulletin.policy.js';
import { ChangeBulletin, CreateBulletinDraft, PublishBulletin } from '../../../application/bulletin-writing.js';
import { CreateServiceComponent, DeleteServiceComponent } from '../../../application/service-catalog-administration.js';
import { ServiceCatalogPolicy } from '../../../application/service-catalog.policy.js';
import { Bulletin } from '../../../domain/bulletin.js';
import { BulletinSchema } from '../bulletin.schema.js';
import type { BulletinDoc } from '../bulletin.schema.js';
import { MongoBulletinStore } from '../mongo-bulletin.store.js';
import { MongoServiceCatalogRepository } from '../mongo-service-catalog.repository.js';
import { ServiceCatalogSchema } from '../service-catalog.schema.js';
import type { ServiceCatalogDoc } from '../service-catalog.schema.js';
import { bulletinStoreContract } from './bulletin.store.contract.js';

describe('MongoBulletinStore', () => {
  let db: TestDatabase;
  let docs: Model<BulletinDoc>;
  let outbox: Model<OutboxDoc>;
  let store: MongoBulletinStore;
  let transactions: MongoTransactionRunner;
  let writer: AggregateWriter;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<BulletinDoc>('Bulletin', BulletinSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([docs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(bulletinsEventSchemas)) schemas.register(type, schema); // the real contracts
    transactions = new MongoTransactionRunner(db.connection);
    writer = new AggregateWriter(transactions, outbox, new OutboxMapper(schemas));
    store = new MongoBulletinStore(scoped(docs), writer);
  });
  afterAll(async () => {
    await db.close();
  });

  const reset = async () => void (await Promise.all([docs.deleteMany({}), outbox.deleteMany({})]));

  bulletinStoreContract(() =>
    Promise.resolve({
      store,
      reset,
      events: async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => row.type),
    }),
  );

  it('reads the alerts kept before a component could be ignored, and what was discarded before a draft could be joined', async () => {
    await reset();
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const bulletin = Bulletin.prepare({ componentIds: [], nameOf: () => undefined, startedAt: new Date(0) }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    (await store.save(bulletin)).unwrap();
    const alerts = { connectionIds: [], services: [], total: 1, active: 1, firstFiredAt: new Date(0), lastRecoveredAt: null, ignored: [] };
    await store.keepAlerts(bulletin.id, alerts);
    await docs.collection.updateOne({ _id: toBinary(bulletin.id) }, { $unset: { 'alerts.ignored': 1 } });
    expect((await store.alertsOf([bulletin.id])).get(bulletin.id)).toEqual(alerts);
    await docs.collection.updateOne({ _id: toBinary(bulletin.id) }, { $set: { discarded: { at: new Date(0), by: null } } });
    expect((await store.findById(bulletin.id)).unwrap().toSnapshot().discarded).toEqual({ at: new Date(0), by: null, into: null });
  });

  it('reads an incident stored before a bulletin said who it is for, when and how many it happened to, as one for every company, and goes on with it', async () => {
    await reset();
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const actor = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '019a0000-0000-7000-8000-0000000000f1', tenantAdmin: true, memberships: [], teamIds: [] } as const;
    const ctx = () => contexts.create({ actor });
    const known = { component: () => true, company: () => true };
    const componentId = '019a0000-0000-7000-8000-0000000000c1';
    const incident = Bulletin.draft({ kind: 'INCIDENT', title: 'Falla', components: [{ componentId, impact: 'DOWN' }], audience: { kind: 'ALL' }, startedAt: null, stage: 'INVESTIGATING', text: 'x' }, known, ctx()).unwrap();
    incident.publish(known.component, ctx()).unwrap();
    (await store.save(incident)).unwrap();
    await docs.collection.updateOne({ _id: toBinary(incident.id) }, { $unset: { audience: 1, schedule: 1, affectedTotal: 1 } });

    const told = { audience: { kind: 'ALL' }, schedule: null, affectedTotal: null };
    for (const read of [await store.open(), await store.openInFull()]) expect(read.find(({ id }) => id === incident.id)).toMatchObject(told);
    const found = (await store.findById(incident.id)).unwrap();
    found.post({ stage: 'RESOLVED', text: 'Ya funciona.' }, ctx()).unwrap();
    (await store.save(found)).unwrap();
    expect(await docs.collection.findOne({ _id: toBinary(incident.id) })).toMatchObject({ ...told, state: 'CLOSED' });
  });

  // ADR-0173 §3: an open incident that lost its only component would be gone for every customer, and nobody would know.
  it('never leaves a published incident naming a component deleted at that moment', async () => {
    const catalogDocs = db.connection.model<ServiceCatalogDoc>('ServiceCatalog', ServiceCatalogSchema);
    await catalogDocs.init();
    const catalogs = new MongoServiceCatalogRepository(scoped(catalogDocs), writer);
    const shared = { bulletins: store, catalogs, widgets: { widgets: () => Promise.resolve([]) }, unitOfWork: transactions, contexts: new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()) };
    const monitoring = { alerted: store, alerts: new InMemoryMonitoringAlertStore(), services: new InMemoryMonitoredServiceStore() };
    const writing = { ...shared, ...monitoring, companies: new InMemoryBulletinCompanies(), policy: new BulletinPolicy(), scheduler: new InMemoryScheduler(new FakeIdGenerator()) };
    const administering = { ...shared, policy: new ServiceCatalogPolicy() };
    const actor = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '019a0000-0000-7000-8000-0000000000f1', tenantAdmin: true, memberships: [], teamIds: [] } as const;
    const component = async (name: string) => (await new CreateServiceComponent(administering).execute({ actor, name })).unwrap().componentId;
    const naming = (componentId: string) => ({ kind: 'INCIDENT' as const, title: 'Falla', components: [{ componentId, impact: 'DOWN' as const }], audience: { kind: 'ALL' as const } });
    const first = await component('First');
    for (let round = 0; round < 12; round += 1) {
      const componentId = await component(`Raced ${round}`);
      const { bulletinId } = (await new CreateBulletinDraft(writing).execute({ actor, draft: { ...naming(first), startedAt: null, stage: 'INVESTIGATING', text: 'x' } })).unwrap();
      (await new PublishBulletin(writing).execute({ actor, bulletinId, version: 1 })).unwrap();
      const [changed, deleted] = await Promise.all([
        new ChangeBulletin(writing).execute({ actor, bulletinId, version: 2, description: naming(componentId) }),
        new DeleteServiceComponent(administering).execute({ actor, componentId }),
      ]);
      const named = (await store.findById(bulletinId)).unwrap().toSnapshot().components.map((c) => c.componentId);
      expect(named, `round ${round}`).toEqual([changed.isOk() ? componentId : first]);
      const catalog = (await catalogs.findByTenant(TEST_TENANT_ID)).unwrap();
      for (const id of named) expect(catalog.describe(id), `round ${round}: ${changed.isOk()} ${deleted.isOk()}`).toBeDefined();
    }
  });
});
