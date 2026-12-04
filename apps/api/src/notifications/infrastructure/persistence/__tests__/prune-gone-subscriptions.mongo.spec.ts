import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryEventRecorder } from '../../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../../test/in-memory/in-memory-unit-of-work.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { CustomerSubscriptionSchema } from '../customer-subscription.schema.js';
import type { CustomerSubscriptionDoc } from '../customer-subscription.schema.js';
import { MongoCustomerSubscriptionRepository } from '../mongo-customer-subscription.repository.js';
import type { SubscriptionTargetRef } from '../../../domain/customer-subscription.js';
import { PruneGoneSubscriptions } from '../../../application/prune-gone-subscriptions.js';

const id = (n: number) => `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'subscription-pruning' };

/** ADR-0140 §1, from the independent verification of the pruning: on the real store, it removes exactly what follows a gone target and nothing else. */
describe('PruneGoneSubscriptions on Mongo', () => {
  let db: TestDatabase;
  let model: Model<CustomerSubscriptionDoc>;
  let repo: MongoCustomerSubscriptionRepository;
  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<CustomerSubscriptionDoc>('CustomerSubscription', CustomerSubscriptionSchema);
    await model.init();
    repo = new MongoCustomerSubscriptionRepository(scoped(model));
  });
  afterAll(async () => { await db.close(); });

  let n = 1000;
  const follow = (agent: number, target: 'CONTACT' | 'COMPANY', t: number) => repo.add({ id: id(n++), agentId: id(agent), target, targetId: id(t), createdAt: new Date() });

  for (const pageSize of [1, 2, 3, 7, 100]) {
    it(`pages of ${String(pageSize)}: removes exactly the subscriptions to gone targets, keeps the rest (many followers, both kinds, another tenant untouched), and a replay removes nothing`, async () => {
      await model.deleteMany({});
      const existing: SubscriptionTargetRef[] = [];
      const goneKeys = new Set<string>();
      // 12 targets of each kind, ids interleaved; even ones exist; 5 agents follow each
      for (let t = 1; t <= 12; t++) for (const kind of ['CONTACT', 'COMPANY'] as const) {
        const exists = t % 2 === 0;
        if (exists) existing.push({ target: kind, targetId: id(t) }); else goneKeys.add(`${kind}/${id(t)}`);
        for (let a = 1; a <= 5; a++) await follow(a, kind, t);
      }
      // same id value as contact exists but as company gone
      existing.push({ target: 'CONTACT', targetId: id(99) });
      for (let a = 1; a <= 5; a++) { await follow(a, 'CONTACT', 99); await follow(a, 'COMPANY', 99); }
      goneKeys.add(`COMPANY/${id(99)}`);
      await inTenant(OTHER_TENANT_ID, async () => { await follow(1, 'CONTACT', 1); await follow(1, 'COMPANY', 99); });
      const customers = { existingOf: (ts: readonly SubscriptionTargetRef[]) => Promise.resolve(ts.filter((t) => existing.some((e) => e.target === t.target && e.targetId === t.targetId))) };
      const events = new InMemoryEventRecorder();
      const prune = new PruneGoneSubscriptions({ subscriptions: repo, customers, events, unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()), logger: new FakeAppLogger(), pageSize });
      const removed = (await prune.execute({ actor: system })).unwrap();
      expect(removed).toBe(goneKeys.size * 5);
      const left = await model.collection.find({ tenantId: { $exists: true } }).toArray();
      const own = (await repo.targetsAfter(null, 1000));
      expect(own.every((t) => !goneKeys.has(`${t.target}/${t.targetId}`))).toBe(true);
      expect(own.length).toBe(existing.length);
      for (let a = 1; a <= 5; a++) expect(await repo.countOf(id(a))).toBe(existing.length);
      expect(left.length).toBe(existing.length * 5 + 2);
      await inTenant(OTHER_TENANT_ID, async () => { expect(await repo.countOf(id(1))).toBe(2); });
      const second = (await prune.execute({ actor: system })).unwrap();
      expect(second).toBe(0);
      expect(events.events.length).toBe(removed);
    });
  }

  it('removes nothing for an agent or a customer: only the system prunes', async () => {
    await model.deleteMany({});
    await follow(1, 'CONTACT', 1);
    const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: id(1), tenantAdmin: true, memberships: [], teamIds: [] };
    const prune = new PruneGoneSubscriptions({ subscriptions: repo, customers: { existingOf: () => Promise.resolve([]) }, events: new InMemoryEventRecorder(), unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()), logger: new FakeAppLogger() });
    for (const actor of [agent, { type: 'CUSTOMER', tenantId: TEST_TENANT_ID } as unknown as ActorRef]) expect((await prune.execute({ actor })).isErr()).toBe(true);
    expect(await repo.countOf(id(1))).toBe(1);
  });

  it('removes nothing when the contacts context cannot tell what exists', async () => {
    await model.deleteMany({});
    await follow(1, 'CONTACT', 1);
    const prune = new PruneGoneSubscriptions({ subscriptions: repo, customers: { existingOf: () => Promise.reject(new Error('db down')) }, events: new InMemoryEventRecorder(), unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()), logger: new FakeAppLogger() });
    await expect(prune.execute({ actor: system })).rejects.toThrow('db down');
    expect(await repo.countOf(id(1))).toBe(1);
  });
});
