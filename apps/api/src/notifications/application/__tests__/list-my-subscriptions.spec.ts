import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryCustomerSubscriptionRepository } from '../../../../test/fakes/in-memory-customer-subscription.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { SubscriptionTargetRef } from '../../domain/customer-subscription.js';
import { SubscriptionNotAllowedError } from '../../domain/notification.errors.js';
import { ListMySubscriptions } from '../list-my-subscriptions.js';
import type { SubscribableCustomers, SubscribableName } from '../ports/subscribable-customers.js';

const AGENT_ID = '00000000-0000-7000-8000-00000000ad03';
const CONTACT = '00000000-0000-7000-8000-00000000c001';
const GONE_CONTACT = '00000000-0000-7000-8000-00000000c002';
const COMPANY = '00000000-0000-7000-8000-00000000c101';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT_ID, tenantAdmin: false, memberships: [{ productId: '00000000-0000-7000-8000-0000000000b1', role: 'VIEWER' }], teamIds: [] };

/** Names what the actor reads; asked with the actor and the targets, so the test sees what the use case hands the port. */
class FakeNames implements SubscribableCustomers {
  asked: Array<{ readonly actor: ActorRef; readonly targets: readonly SubscriptionTargetRef[] }> = [];
  canRead(): Promise<boolean> {
    return Promise.resolve(true);
  }
  namesOf(asking: ActorRef, targets: readonly SubscriptionTargetRef[]): Promise<readonly SubscribableName[]> {
    this.asked.push({ actor: asking, targets });
    return Promise.resolve([
      { target: 'CONTACT', targetId: CONTACT, name: 'Jane Roe', companyName: 'ACME Ltda.' },
      { target: 'COMPANY', targetId: COMPANY, name: 'ACME Ltda.', companyName: null },
    ]);
  }
}

describe('ListMySubscriptions (ADR-0140 §6)', () => {
  let subscriptions: InMemoryCustomerSubscriptionRepository;
  let names: FakeNames;
  let list: ListMySubscriptions;

  beforeEach(() => {
    subscriptions = new InMemoryCustomerSubscriptionRepository();
    names = new FakeNames();
    list = new ListMySubscriptions({ subscriptions, customers: names });
  });

  const add = (id: string, agentId: string, target: 'CONTACT' | 'COMPANY', targetId: string, minute: number) =>
    subscriptions.add({ id: `00000000-0000-7000-8000-0000000000${id}`, agentId, target, targetId, createdAt: new Date(Date.UTC(2026, 11, 3, 10, minute)) });

  it('lists the own subscriptions newest first, each with its name and, for a contact, its company', async () => {
    await add('01', AGENT_ID, 'CONTACT', CONTACT, 1);
    await add('02', AGENT_ID, 'COMPANY', COMPANY, 2);
    await add('03', '00000000-0000-7000-8000-00000000ad04', 'COMPANY', COMPANY, 3);

    expect(expectOk(await list.execute({ actor }))).toEqual([
      { target: 'COMPANY', targetId: COMPANY, name: 'ACME Ltda.', companyName: null, createdAt: new Date(Date.UTC(2026, 11, 3, 10, 2)) },
      { target: 'CONTACT', targetId: CONTACT, name: 'Jane Roe', companyName: 'ACME Ltda.', createdAt: new Date(Date.UTC(2026, 11, 3, 10, 1)) },
    ]);
    expect(names.asked).toEqual([{ actor, targets: [{ target: 'COMPANY', targetId: COMPANY }, { target: 'CONTACT', targetId: CONTACT }] }]);
  });

  it('keeps what the agent can no longer read, with no name and no company, so it can still be removed', async () => {
    await add('01', AGENT_ID, 'CONTACT', GONE_CONTACT, 1);
    expect(expectOk(await list.execute({ actor }))).toEqual([{ target: 'CONTACT', targetId: GONE_CONTACT, name: null, companyName: null, createdAt: new Date(Date.UTC(2026, 11, 3, 10, 1)) }]);
  });

  it('is empty for an agent who follows nothing, without asking for any name', async () => {
    expect(expectOk(await list.execute({ actor }))).toEqual([]);
    expect(names.asked).toEqual([]);
  });

  it('refuses what is not an agent', async () => {
    const system = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } as ActorRef;
    expectErr(await list.execute({ actor: system }), SubscriptionNotAllowedError);
  });
});
