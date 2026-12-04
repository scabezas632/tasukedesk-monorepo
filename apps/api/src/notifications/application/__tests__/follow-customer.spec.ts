import { notificationsEventSchemas } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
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
import { SubscriptionLimitReachedError, SubscriptionNotAllowedError, SubscriptionTargetNotFoundError } from '../../domain/notification.errors.js';
import { FollowCustomer } from '../follow-customer.js';
import type { SubscribableCustomers } from '../ports/subscribable-customers.js';
import { UnfollowCustomer } from '../unfollow-customer.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const CONTACT = '00000000-0000-7000-8000-00000000c001';
const COMPANY = '00000000-0000-7000-8000-00000000c101';
const AGENT_ID = '00000000-0000-7000-8000-00000000ad03';
const base: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT_ID, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const viewer: ActorRef = { ...base, memberships: [{ productId: PRODUCT, role: 'VIEWER' }] };
const adminWithoutRole: ActorRef = { ...base, tenantAdmin: true, memberships: [] };

/** The contacts and companies the actor reads: a fixed set. */
class FakeSubscribableCustomers implements SubscribableCustomers {
  constructor(private readonly readable: readonly SubscriptionTargetRef[]) {}
  canRead(_actor: ActorRef, target: SubscriptionTargetRef): Promise<boolean> {
    return Promise.resolve(this.readable.some((t) => t.target === target.target && t.targetId === target.targetId));
  }
  namesOf(): Promise<never[]> {
    return Promise.resolve([]);
  }
}

describe('FollowCustomer and UnfollowCustomer (ADR-0140 §1, §6)', () => {
  let subscriptions: InMemoryCustomerSubscriptionRepository;
  let events: InMemoryEventRecorder;
  let clock: FakeClock;
  let follow: FollowCustomer;
  let unfollow: UnfollowCustomer;

  beforeEach(() => {
    subscriptions = new InMemoryCustomerSubscriptionRepository();
    events = new InMemoryEventRecorder();
    clock = new FakeClock();
    const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    const customers = new FakeSubscribableCustomers([{ target: 'CONTACT', targetId: CONTACT }, { target: 'COMPANY', targetId: COMPANY }]);
    follow = new FollowCustomer({ subscriptions, customers, events, unitOfWork: new InMemoryUnitOfWork(), contexts });
    unfollow = new UnfollowCustomer({ subscriptions, events, unitOfWork: new InMemoryUnitOfWork(), contexts });
  });

  describe('follow', () => {
    it('stores the subscription of the agent and records its event with ids only', async () => {
      expectOk(await follow.execute({ actor: base, target: 'COMPANY', targetId: COMPANY }));

      const stored = await subscriptions.listOf(AGENT_ID);
      expect(stored).toEqual([expect.objectContaining({ agentId: AGENT_ID, target: 'COMPANY', targetId: COMPANY, createdAt: clock.now() })]);
      expect(events.events).toHaveLength(1);
      expect(events.events[0]).toMatchObject({
        type: 'notifications.subscription-added',
        aggregateType: 'AgentSubscriptions',
        aggregateId: AGENT_ID,
        productId: null,
        payload: { agentId: AGENT_ID, target: 'COMPANY', targetId: COMPANY },
        actor: { type: 'AGENT', id: AGENT_ID },
      });
      expect(Object.keys(events.events[0]?.payload ?? {}).sort()).toEqual(['agentId', 'target', 'targetId']);
      expect(notificationsEventSchemas['notifications.subscription-added'].safeParse(events.events[0]?.payload).success).toBe(true); // the real contract
    });

    it('is open to a reader (VIEWER)', async () => {
      expectOk(await follow.execute({ actor: viewer, target: 'CONTACT', targetId: CONTACT }));
      expect(await subscriptions.countOf(AGENT_ID)).toBe(1);
    });

    it.each<[string, ActorRef]>([
      ['an organization administrator with no role in any product', adminWithoutRole],
      ['a customer', { type: 'CUSTOMER', tenantId: TEST_TENANT_ID, contactId: CONTACT, productId: PRODUCT } as unknown as ActorRef],
      ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' }],
    ])('refuses %s, and stores and records nothing', async (_, actor) => {
      expectErr(await follow.execute({ actor, target: 'CONTACT', targetId: CONTACT }), SubscriptionNotAllowedError);
      expect([await subscriptions.countOf(AGENT_ID), events.events]).toEqual([0, []]);
    });

    it.each([
      ['a contact the actor cannot read', 'CONTACT', '00000000-0000-7000-8000-00000000c0ff'],
      ['a company the actor cannot read', 'COMPANY', '00000000-0000-7000-8000-00000000c1ff'],
      ['a contact id that is a company\'s', 'CONTACT', COMPANY],
      ['a value that is not an id', 'CONTACT', 'not-an-id'],
    ] as const)('does not find %s (404), and stores and records nothing', async (_, target, targetId) => {
      expectErr(await follow.execute({ actor: base, target, targetId }), SubscriptionTargetNotFoundError);
      expect([await subscriptions.countOf(AGENT_ID), events.events]).toEqual([0, []]);
    });

    it('is Ok and records nothing when the agent already follows it', async () => {
      expectOk(await follow.execute({ actor: base, target: 'CONTACT', targetId: CONTACT }));
      events.events.length = 0;
      expectOk(await follow.execute({ actor: base, target: 'CONTACT', targetId: CONTACT }));
      expect(await subscriptions.countOf(AGENT_ID)).toBe(1);
      expect(events.events).toEqual([]);
    });

    describe('at the limit of 200', () => {
      beforeEach(async () => {
        for (let i = 0; i < MAX_SUBSCRIPTIONS_PER_AGENT; i += 1) {
          await subscriptions.add({ id: `00000000-0000-7000-8000-${(i + 1).toString(16).padStart(12, '0')}`, agentId: AGENT_ID, target: 'COMPANY', targetId: i === 0 ? COMPANY : `00000000-0000-7000-8000-${(i + 0xa000).toString(16).padStart(12, '0')}`, createdAt: clock.now() });
        }
      });

      it('refuses the 201st with the limit error, and stores and records nothing', async () => {
        const error = expectErr(await follow.execute({ actor: base, target: 'CONTACT', targetId: CONTACT }), SubscriptionLimitReachedError);
        expect(error).toMatchObject({ limit: 200 });
        expect([await subscriptions.countOf(AGENT_ID), events.events]).toEqual([200, []]);
      });

      it('still answers Ok to what the agent already follows', async () => {
        expectOk(await follow.execute({ actor: base, target: 'COMPANY', targetId: COMPANY }));
        expect(await subscriptions.countOf(AGENT_ID)).toBe(200);
        expect(events.events).toEqual([]);
      });
    });
  });

  describe('unfollow', () => {
    it('removes the own subscription and records its event with ids only', async () => {
      expectOk(await follow.execute({ actor: base, target: 'CONTACT', targetId: CONTACT }));
      events.events.length = 0;
      expectOk(await unfollow.execute({ actor: base, target: 'CONTACT', targetId: CONTACT }));
      expect(await subscriptions.countOf(AGENT_ID)).toBe(0);
      expect(events.events).toHaveLength(1);
      expect(events.events[0]).toMatchObject({ type: 'notifications.subscription-removed', aggregateType: 'AgentSubscriptions', aggregateId: AGENT_ID, productId: null, payload: { agentId: AGENT_ID, target: 'CONTACT', targetId: CONTACT } });
      expect(notificationsEventSchemas['notifications.subscription-removed'].safeParse(events.events[0]?.payload).success).toBe(true); // the real contract
    });

    it('is Ok and records nothing for what the agent did not follow, and leaves the subscription of another agent', async () => {
      const other: ActorRef = { ...base, agentId: '00000000-0000-7000-8000-00000000ad04' };
      expectOk(await follow.execute({ actor: other, target: 'CONTACT', targetId: CONTACT }));
      events.events.length = 0;
      expectOk(await unfollow.execute({ actor: base, target: 'CONTACT', targetId: CONTACT }));
      expect(events.events).toEqual([]);
      expect(await subscriptions.countOf('00000000-0000-7000-8000-00000000ad04')).toBe(1);
    });

    it('needs no read check: it drops what the agent can no longer read, even without a role in any product', async () => {
      await subscriptions.add({ id: '00000000-0000-7000-8000-0000000000f1', agentId: AGENT_ID, target: 'COMPANY', targetId: '00000000-0000-7000-8000-00000000c1ff', createdAt: clock.now() });
      expectOk(await unfollow.execute({ actor: { ...base, memberships: [] }, target: 'COMPANY', targetId: '00000000-0000-7000-8000-00000000c1ff' }));
      expect(await subscriptions.countOf(AGENT_ID)).toBe(0);
    });

    it('refuses what is not an agent', async () => {
      const customer = { type: 'CUSTOMER', tenantId: TEST_TENANT_ID, contactId: CONTACT, productId: PRODUCT } as unknown as ActorRef;
      expectErr(await unfollow.execute({ actor: customer, target: 'CONTACT', targetId: CONTACT }), SubscriptionNotAllowedError);
    });
  });
});
