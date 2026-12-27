import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { firstFired } from '../../../domain/monitoring-alert.js';
import { MongoMonitoringAlertStore } from '../mongo-monitoring-alert.store.js';
import { MonitoringAlertSchema } from '../monitoring-alert.schema.js';
import type { MonitoringAlertDoc } from '../monitoring-alert.schema.js';
import { monitoringAlertStoreContract } from './monitoring-alert.store.contract.js';

describe('the Mongo store of the alerts of the monitoring', () => {
  let db: TestDatabase;
  let docs: Model<MonitoringAlertDoc>;
  let alerts: MongoMonitoringAlertStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<MonitoringAlertDoc>('MonitoringAlert', MonitoringAlertSchema);
    await docs.init();
    alerts = new MongoMonitoringAlertStore(scoped(docs));
  });
  afterAll(async () => {
    await db.close();
  });

  const reset = async () => void (await docs.deleteMany({}));

  monitoringAlertStoreContract(() => Promise.resolve({ alerts, reset }));

  it('finds the last one of an identifier, and those of an incident, each by its own index', async () => {
    await reset();
    const [clock, connectionId, other] = [new FakeClock(), '019a0000-0000-7000-8000-0000000000c1', '019a0000-0000-7000-8000-0000000000c2'];
    const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    const incidentOf = (i: number) => `019a0000-0000-7000-8000-0000000001${String(i % 10).padStart(2, '0')}`;
    for (let i = 0; i < 300; i += 1) {
      const firing = { connectionId: i % 3 === 0 ? connectionId : other, alert: { hash: String(i % 30).padStart(64, '0'), shown: 'g' }, services: ['a'], at: clock.now() };
      await alerts.keep(firstFired(firing, incidentOf(i), contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
    }
    const uses = async () => new Map((await docs.collection.aggregate<{ key: object; accesses: { ops: number | bigint } }>([{ $indexStats: {} }]).toArray()).map(({ key, accesses }) => [Object.keys(key).join(' '), Number(accesses.ops)]));
    const usedBy = async (work: () => Promise<unknown>): Promise<string[]> => {
      const before = await uses();
      await work();
      return [...(await uses())].filter(([index, ops]) => ops > (before.get(index) ?? 0)).map(([index]) => index);
    };
    expect(await usedBy(() => alerts.latest(connectionId, '3'.padStart(64, '0')))).toEqual(['tenantId connectionId alert.hash _id']);
    expect(await usedBy(() => alerts.of(incidentOf(3), 100))).toEqual(['tenantId bulletinId _id']);
    expect(await usedBy(() => alerts.activeServices(incidentOf(3)))).toEqual(['tenantId bulletinId _id']);
    expect(await usedBy(() => alerts.move([incidentOf(4), incidentOf(5)], incidentOf(3)))).toEqual(['tenantId bulletinId _id']);
  });
});
