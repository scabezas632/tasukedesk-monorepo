import { beforeEach, describe, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { CustomerSubscription, SubscriptionTarget } from '../../../domain/customer-subscription.js';
import type { CustomerSubscriptionRepository } from '../../../domain/customer-subscription.repository.js';

export interface CustomerSubscriptionRepositoryWorld {
  readonly repository: CustomerSubscriptionRepository;
  reset(): Promise<void>;
}

export const AGENT_A = '00000000-0000-7000-8000-00000000a901';
export const AGENT_B = '00000000-0000-7000-8000-00000000a902';
export const CONTACT_1 = '00000000-0000-7000-8000-00000000c001';
export const CONTACT_2 = '00000000-0000-7000-8000-00000000c002';
export const COMPANY_1 = '00000000-0000-7000-8000-00000000c101';

let counter = 0;
/** A subscription with its own id and an instant one minute after the previous one built. */
export const aSubscription = (seed: { readonly agentId?: string; readonly target?: SubscriptionTarget; readonly targetId?: string; readonly createdAt?: Date } = {}): CustomerSubscription => {
  counter += 1;
  return {
    id: `00000000-0000-7000-8000-${counter.toString(16).padStart(12, '0')}`,
    agentId: seed.agentId ?? AGENT_A,
    target: seed.target ?? 'CONTACT',
    targetId: seed.targetId ?? CONTACT_1,
    createdAt: seed.createdAt ?? new Date(Date.UTC(2026, 11, 3, 10, counter)),
  };
};

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function customerSubscriptionRepositoryContract(make: () => Promise<CustomerSubscriptionRepositoryWorld>): void {
  let world: CustomerSubscriptionRepositoryWorld;
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  describe('CustomerSubscriptionRepository contract', () => {
    it('stores a subscription and lists it with every field', async () => {
      const subscription = aSubscription();
      expect(await world.repository.add(subscription)).toBe(true);
      expect(await world.repository.listOf(AGENT_A)).toEqual([subscription]);
    });

    it('is unique per agent and target: a second add changes nothing and says so', async () => {
      const first = aSubscription();
      await world.repository.add(first);
      expect(await world.repository.add(aSubscription())).toBe(false);
      expect(await world.repository.listOf(AGENT_A)).toEqual([first]);
      expect(await world.repository.countOf(AGENT_A)).toBe(1);
    });

    it('lets two agents follow the same target, and one agent a contact and a company that share an id value apart', async () => {
      await world.repository.add(aSubscription({ agentId: AGENT_A }));
      expect(await world.repository.add(aSubscription({ agentId: AGENT_B }))).toBe(true);
      expect(await world.repository.add(aSubscription({ agentId: AGENT_A, target: 'COMPANY' }))).toBe(true);
      expect(await world.repository.countOf(AGENT_A)).toBe(2);
      expect(await world.repository.countOf(AGENT_B)).toBe(1);
    });

    it('removes the subscription of that agent only, and says whether there was one', async () => {
      await world.repository.add(aSubscription({ agentId: AGENT_A }));
      await world.repository.add(aSubscription({ agentId: AGENT_B }));
      expect(await world.repository.remove(AGENT_A, { target: 'CONTACT', targetId: CONTACT_1 })).toBe(true);
      expect(await world.repository.remove(AGENT_A, { target: 'CONTACT', targetId: CONTACT_1 })).toBe(false);
      expect(await world.repository.remove(AGENT_A, { target: 'COMPANY', targetId: CONTACT_1 })).toBe(false);
      expect(await world.repository.countOf(AGENT_A)).toBe(0);
      expect(await world.repository.countOf(AGENT_B)).toBe(1);
    });

    it('lists the subscriptions of an agent, newest first', async () => {
      const oldest = aSubscription({ targetId: CONTACT_1 });
      const middle = aSubscription({ target: 'COMPANY', targetId: COMPANY_1 });
      const newest = aSubscription({ targetId: CONTACT_2 });
      for (const subscription of [middle, newest, oldest]) await world.repository.add(subscription);
      expect((await world.repository.listOf(AGENT_A)).map((s) => s.id)).toEqual([newest.id, middle.id, oldest.id]);
      expect(await world.repository.listOf(AGENT_B)).toEqual([]);
    });

    it('finds who follows any of a set of targets, once for each target followed', async () => {
      await world.repository.add(aSubscription({ agentId: AGENT_A, targetId: CONTACT_1 }));
      await world.repository.add(aSubscription({ agentId: AGENT_A, target: 'COMPANY', targetId: COMPANY_1 }));
      await world.repository.add(aSubscription({ agentId: AGENT_B, target: 'COMPANY', targetId: COMPANY_1 }));
      await world.repository.add(aSubscription({ agentId: AGENT_B, targetId: CONTACT_2 }));
      const found = await world.repository.subscribersOf([{ target: 'CONTACT', targetId: CONTACT_1 }, { target: 'COMPANY', targetId: COMPANY_1 }]);
      const key = (s: { agentId: string; target: string; targetId: string }): string => `${s.agentId}/${s.target}/${s.targetId}`;
      expect(found.map(key).sort()).toEqual([`${AGENT_A}/COMPANY/${COMPANY_1}`, `${AGENT_A}/CONTACT/${CONTACT_1}`, `${AGENT_B}/COMPANY/${COMPANY_1}`].sort());
      expect(await world.repository.subscribersOf([])).toEqual([]);
      expect(await world.repository.subscribersOf([{ target: 'COMPANY', targetId: CONTACT_1 }])).toEqual([]);
    });

    it('walks the followed targets in pages, each target once, in a stable order, past the first page', async () => {
      await world.repository.add(aSubscription({ agentId: AGENT_A, targetId: CONTACT_2 }));
      await world.repository.add(aSubscription({ agentId: AGENT_B, targetId: CONTACT_2 })); // the same target, followed twice
      await world.repository.add(aSubscription({ agentId: AGENT_A, targetId: CONTACT_1 }));
      await world.repository.add(aSubscription({ agentId: AGENT_A, target: 'COMPANY', targetId: COMPANY_1 }));
      const walked: string[] = [];
      let after: { target: SubscriptionTarget; targetId: string } | null = null;
      for (let guard = 0; guard < 10; guard += 1) {
        const page = await world.repository.targetsAfter(after, 2);
        if (page.length === 0) break;
        walked.push(...page.map((t) => `${t.target}/${t.targetId}`));
        after = page[page.length - 1] ?? null;
      }
      expect(walked).toEqual([`COMPANY/${COMPANY_1}`, `CONTACT/${CONTACT_1}`, `CONTACT/${CONTACT_2}`]);
      expect(await world.repository.targetsAfter(null, 0)).toEqual([]);
    });

    it('walks only the targets of the current tenant', async () => {
      await world.repository.add(aSubscription());
      await inTenant(OTHER_TENANT_ID, async () => {
        expect(await world.repository.targetsAfter(null, 10)).toEqual([]);
      });
      expect(await world.repository.targetsAfter(null, 10)).toEqual([{ target: 'CONTACT', targetId: CONTACT_1 }]);
    });

    it('keeps the subscriptions of each tenant apart', async () => {
      await world.repository.add(aSubscription());
      await inTenant(OTHER_TENANT_ID, async () => {
        expect(await world.repository.countOf(AGENT_A)).toBe(0);
        expect(await world.repository.subscribersOf([{ target: 'CONTACT', targetId: CONTACT_1 }])).toEqual([]);
        expect(await world.repository.remove(AGENT_A, { target: 'CONTACT', targetId: CONTACT_1 })).toBe(false);
        expect(await world.repository.add(aSubscription())).toBe(true);
      });
      expect(await world.repository.countOf(AGENT_A)).toBe(1);
    });
  });
}
