import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCustomerSubscriptionRepository } from '../../../../test/fakes/in-memory-customer-subscription.repository.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { MAX_SUBSCRIPTIONS_PER_AGENT } from '../../domain/customer-subscription.js';
import type { SubscriptionTargetRef } from '../../domain/customer-subscription.js';
import { SubscriptionNotAllowedError } from '../../domain/notification.errors.js';
import type { ExistingCustomers } from '../ports/subscribable-customers.js';
import { PruneGoneSubscriptions } from '../prune-gone-subscriptions.js';

const AGENT_A = '00000000-0000-7000-8000-00000000ad01';
const AGENT_B = '00000000-0000-7000-8000-00000000ad02';
const CONTACT_GONE = '00000000-0000-7000-8000-00000000c001';
const CONTACT_KEPT = '00000000-0000-7000-8000-00000000c002';
const COMPANY_GONE = '00000000-0000-7000-8000-00000000c101';
const COMPANY_KEPT = '00000000-0000-7000-8000-00000000c102';
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'subscription-pruning' };
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT_A, tenantAdmin: true, memberships: [], teamIds: [] };

/** The contacts and companies that still exist: a fixed set. Counts how many targets it was asked about. */
class FakeExistingCustomers implements ExistingCustomers {
  asked = 0;
  constructor(private readonly existing: readonly SubscriptionTargetRef[]) {}
  existingOf(targets: readonly SubscriptionTargetRef[]): Promise<readonly SubscriptionTargetRef[]> {
    this.asked += targets.length;
    return Promise.resolve(targets.filter((t) => this.existing.some((e) => e.target === t.target && e.targetId === t.targetId)));
  }
}

let counter = 0;
const follow = (subscriptions: InMemoryCustomerSubscriptionRepository, agentId: string, target: SubscriptionTargetRef['target'], targetId: string): Promise<boolean> => {
  counter += 1;
  return subscriptions.add({ id: `00000000-0000-7000-8000-${counter.toString(16).padStart(12, '0')}`, agentId, target, targetId, createdAt: new Date('2026-12-03T10:00:00.000Z') });
};

describe('PruneGoneSubscriptions (ADR-0140 §1, ADR-0115 §3)', () => {
  let subscriptions: InMemoryCustomerSubscriptionRepository;
  let events: InMemoryEventRecorder;
  let logger: FakeAppLogger;
  let build: (existing: readonly SubscriptionTargetRef[], pageSize?: number) => { prune: PruneGoneSubscriptions; customers: FakeExistingCustomers };

  beforeEach(() => {
    subscriptions = new InMemoryCustomerSubscriptionRepository();
    events = new InMemoryEventRecorder();
    logger = new FakeAppLogger();
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    build = (existing, pageSize) => {
      const customers = new FakeExistingCustomers(existing);
      return { customers, prune: new PruneGoneSubscriptions({ subscriptions, customers, events, unitOfWork: new InMemoryUnitOfWork(), contexts, logger, pageSize }) };
    };
  });

  it('removes the subscriptions to a gone contact and a gone company, each with its event of the system and ids only', async () => {
    await follow(subscriptions, AGENT_A, 'CONTACT', CONTACT_GONE);
    await follow(subscriptions, AGENT_B, 'CONTACT', CONTACT_GONE);
    await follow(subscriptions, AGENT_A, 'COMPANY', COMPANY_GONE);
    const { prune } = build([]);

    const removed = expectOk(await prune.execute({ actor: system }));

    expect(removed).toBe(3);
    expect(await subscriptions.countOf(AGENT_A)).toBe(0);
    expect(await subscriptions.countOf(AGENT_B)).toBe(0);
    expect(events.events).toHaveLength(3);
    for (const event of events.events) {
      expect(event).toMatchObject({ type: 'notifications.subscription-removed', aggregateType: 'AgentSubscriptions', productId: null, actor: { type: 'SYSTEM', id: 'subscription-pruning' } });
      expect(Object.keys(event.payload).sort()).toEqual(['agentId', 'target', 'targetId']);
    }
    expect(events.events.map((e) => e.payload)).toEqual(
      expect.arrayContaining([
        { agentId: AGENT_A, target: 'CONTACT', targetId: CONTACT_GONE },
        { agentId: AGENT_B, target: 'CONTACT', targetId: CONTACT_GONE },
        { agentId: AGENT_A, target: 'COMPANY', targetId: COMPANY_GONE },
      ]),
    );
  });

  it('keeps the subscriptions to a contact and a company that exist, and a contact and a company that share an id value apart', async () => {
    await follow(subscriptions, AGENT_A, 'CONTACT', CONTACT_KEPT);
    await follow(subscriptions, AGENT_A, 'COMPANY', COMPANY_KEPT);
    await follow(subscriptions, AGENT_A, 'CONTACT', CONTACT_GONE);
    const { prune } = build([{ target: 'CONTACT', targetId: CONTACT_KEPT }, { target: 'COMPANY', targetId: COMPANY_KEPT }, { target: 'COMPANY', targetId: CONTACT_GONE }]);

    expect(expectOk(await prune.execute({ actor: system }))).toBe(1);

    expect((await subscriptions.listOf(AGENT_A)).map((s) => `${s.target}/${s.targetId}`).sort()).toEqual([`COMPANY/${COMPANY_KEPT}`, `CONTACT/${CONTACT_KEPT}`]);
    expect(events.events).toHaveLength(1);
  });

  it('removes nothing more when it runs again (a replay of the event), and records nothing', async () => {
    await follow(subscriptions, AGENT_A, 'CONTACT', CONTACT_GONE);
    await follow(subscriptions, AGENT_A, 'CONTACT', CONTACT_KEPT);
    const { prune } = build([{ target: 'CONTACT', targetId: CONTACT_KEPT }]);

    expect(expectOk(await prune.execute({ actor: system }))).toBe(1);
    expect(expectOk(await prune.execute({ actor: system }))).toBe(0);

    expect(events.events).toHaveLength(1);
    expect(await subscriptions.countOf(AGENT_A)).toBe(1);
  });

  it('walks past the first page of targets', async () => {
    const ids = Array.from({ length: 5 }, (_, i) => `00000000-0000-7000-8000-00000000c2${i.toString(16).padStart(2, '0')}`);
    for (const id of ids) await follow(subscriptions, AGENT_A, 'CONTACT', id);
    await follow(subscriptions, AGENT_A, 'COMPANY', COMPANY_KEPT);
    const { prune, customers } = build([{ target: 'COMPANY', targetId: COMPANY_KEPT }, { target: 'CONTACT', targetId: ids[3] ?? '' }], 2);

    expect(expectOk(await prune.execute({ actor: system }))).toBe(4);

    expect((await subscriptions.listOf(AGENT_A)).map((s) => s.targetId).sort()).toEqual([COMPANY_KEPT, ids[3]].sort());
    expect(customers.asked).toBe(6); // every target asked once, never the same one twice
  });

  it('frees the cap: removed subscriptions no longer count', async () => {
    for (let i = 0; i < MAX_SUBSCRIPTIONS_PER_AGENT; i += 1) await follow(subscriptions, AGENT_A, 'CONTACT', `00000000-0000-7000-8000-0000${(0xc3000000 + i).toString(16).padStart(8, '0')}`);
    const { prune } = build([]);
    await prune.execute({ actor: system });
    expect(await subscriptions.countOf(AGENT_A)).toBe(0);
  });

  it('logs ids and counts only', async () => {
    await follow(subscriptions, AGENT_A, 'CONTACT', CONTACT_GONE);
    const { prune } = build([]);
    await prune.execute({ actor: system });
    expect(logger.infos).toEqual([{ event: 'gone_subscriptions_pruned', fields: { tenantId: TEST_TENANT_ID, removed: 1 } }]);
  });

  it('is for the system alone: a person never runs it', async () => {
    await follow(subscriptions, AGENT_A, 'CONTACT', CONTACT_GONE);
    const { prune } = build([]);
    expectErr(await prune.execute({ actor: agent }), SubscriptionNotAllowedError);
    expect(await subscriptions.countOf(AGENT_A)).toBe(1);
    expect(events.events).toHaveLength(0);
  });
});
