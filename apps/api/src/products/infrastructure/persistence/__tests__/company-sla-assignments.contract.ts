import { beforeEach, describe, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { CompanySlaAssignments } from '../../../application/ports/company-sla-assignments.js';

export const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000a2';
const [ACME, GLOBEX, INITECH] = ['00000000-0000-7000-8000-0000000000c1', '00000000-0000-7000-8000-0000000000c2', '00000000-0000-7000-8000-0000000000c3'];
const [PREMIUM, GOLD] = ['00000000-0000-7000-8000-0000000000d1', '00000000-0000-7000-8000-0000000000d2'];

export interface CompanySlaAssignmentsWorld {
  readonly store: CompanySlaAssignments;
  reset(): Promise<void>;
}

/** The suite both the in-memory and the Mongo store must pass (ADR-0060 §3). */
export function companySlaAssignmentsContract(make: () => Promise<CompanySlaAssignmentsWorld>): void {
  let store: CompanySlaAssignments;
  beforeEach(async () => {
    const world = await make();
    await world.reset();
    store = world.store;
  });

  describe('CompanySlaAssignments contract', () => {
    it('assigns, replaces and clears the policy of a company in a product, by canonical id', async () => {
      expect((await store.policyOf(PRODUCT, ACME)).isNone()).toBe(true);
      await store.assign(PRODUCT, ACME.toUpperCase(), PREMIUM.toUpperCase());
      expect((await store.policyOf(PRODUCT.toUpperCase(), ACME)).unwrap()).toBe(PREMIUM);
      await store.assign(PRODUCT, ACME, GOLD);
      expect((await store.policyOf(PRODUCT, ACME)).unwrap()).toBe(GOLD);
      expect((await store.policyOf(OTHER_PRODUCT, ACME)).isNone()).toBe(true);
      await store.assign(PRODUCT, ACME, null);
      expect((await store.policyOf(PRODUCT, ACME)).isNone()).toBe(true);
    });

    it('pages the assignments of a product by company, newest first, keeping only the policies asked', async () => {
      for (const [company, policy] of [[ACME, PREMIUM], [GLOBEX, GOLD], [INITECH, PREMIUM]] as const) await store.assign(PRODUCT, company, policy);
      await store.assign(OTHER_PRODUCT, ACME, PREMIUM);
      const all = [PREMIUM, GOLD];
      expect(await store.page(PRODUCT, { policyIds: all, limit: 2 })).toEqual([{ companyId: INITECH, policyId: PREMIUM }, { companyId: GLOBEX, policyId: GOLD }]);
      expect(await store.page(PRODUCT, { policyIds: all, after: GLOBEX, limit: 2 })).toEqual([{ companyId: ACME, policyId: PREMIUM }]);
      expect(await store.page(PRODUCT, { policyIds: [GOLD], limit: 5 })).toEqual([{ companyId: GLOBEX, policyId: GOLD }]);
      expect(await store.page(PRODUCT, { policyIds: all, after: 'not-an-id', limit: 5 })).toEqual([]);
    });

    it('answers the policy of a company in each product asked, in one read', async () => {
      await store.assign(PRODUCT, ACME, PREMIUM);
      await store.assign(OTHER_PRODUCT, ACME, GOLD);
      await store.assign(PRODUCT, GLOBEX, GOLD);
      expect(await store.ofCompany(ACME, [PRODUCT, OTHER_PRODUCT])).toEqual(new Map([[PRODUCT, PREMIUM], [OTHER_PRODUCT, GOLD]]));
      expect(await store.ofCompany(ACME, [OTHER_PRODUCT])).toEqual(new Map([[OTHER_PRODUCT, GOLD]]));
      expect(await store.ofCompany(INITECH, [PRODUCT])).toEqual(new Map());
    });

    it('never throws on a value that is not an id', async () => {
      await store.assign('nope', ACME, PREMIUM);
      expect((await store.policyOf(PRODUCT, 'nope')).isNone()).toBe(true);
      expect(await store.ofCompany('nope', [PRODUCT])).toEqual(new Map());
    });

    it('keeps the assignments of one organization out of another (ADR-0030)', async () => {
      await store.assign(PRODUCT, ACME, PREMIUM);
      await inTenant(OTHER_TENANT_ID, async () => {
        expect((await store.policyOf(PRODUCT, ACME)).isNone()).toBe(true);
        expect(await store.page(PRODUCT, { policyIds: [PREMIUM], limit: 5 })).toEqual([]);
        expect(await store.ofCompany(ACME, [PRODUCT])).toEqual(new Map());
      });
    });
  });
}
