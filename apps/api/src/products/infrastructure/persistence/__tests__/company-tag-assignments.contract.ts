import { beforeEach, describe, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { CompanyTagAssignments } from '../../../application/ports/company-tag-assignments.js';

export const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000a2';
const [ACME, GLOBEX, INITECH] = ['00000000-0000-7000-8000-0000000000c1', '00000000-0000-7000-8000-0000000000c2', '00000000-0000-7000-8000-0000000000c3'];
const [CHURN, MIGRATION] = ['00000000-0000-7000-8000-0000000000d1', '00000000-0000-7000-8000-0000000000d2'];

export interface CompanyTagAssignmentsWorld {
  readonly store: CompanyTagAssignments;
  reset(): Promise<void>;
}

/** The suite both the in-memory and the Mongo store must pass (ADR-0091 §3). */
export function companyTagAssignmentsContract(make: () => Promise<CompanyTagAssignmentsWorld>): void {
  let store: CompanyTagAssignments;
  beforeEach(async () => {
    const world = await make();
    await world.reset();
    store = world.store;
  });

  describe('CompanyTagAssignments contract', () => {
    it('sets, replaces and clears the tags of a company in a product, by canonical id, keeping their order', async () => {
      expect(await store.tagsOf(PRODUCT, ACME)).toEqual([]);
      await store.assign(PRODUCT, ACME.toUpperCase(), [MIGRATION.toUpperCase(), CHURN]);
      expect(await store.tagsOf(PRODUCT.toUpperCase(), ACME)).toEqual([MIGRATION, CHURN]);
      await store.assign(PRODUCT, ACME, [CHURN]);
      expect(await store.tagsOf(PRODUCT, ACME)).toEqual([CHURN]);
      expect(await store.tagsOf(OTHER_PRODUCT, ACME)).toEqual([]);
      await store.assign(PRODUCT, ACME, []);
      expect(await store.tagsOf(PRODUCT, ACME)).toEqual([]);
      expect(await store.page(PRODUCT, { limit: 5 })).toEqual([]);
    });

    it('pages the companies with tags in a product by company, newest first', async () => {
      for (const company of [ACME, GLOBEX, INITECH]) await store.assign(PRODUCT, company, [CHURN]);
      await store.assign(OTHER_PRODUCT, ACME, [MIGRATION]);
      expect(await store.page(PRODUCT, { limit: 2 })).toEqual([{ companyId: INITECH, tagIds: [CHURN] }, { companyId: GLOBEX, tagIds: [CHURN] }]);
      expect(await store.page(PRODUCT, { after: GLOBEX, limit: 2 })).toEqual([{ companyId: ACME, tagIds: [CHURN] }]);
      expect(await store.page(PRODUCT, { after: 'not-an-id', limit: 5 })).toEqual([]);
    });

    it('answers the tags of a company in each product asked, in one read', async () => {
      await store.assign(PRODUCT, ACME, [CHURN]);
      await store.assign(OTHER_PRODUCT, ACME, [MIGRATION, CHURN]);
      await store.assign(PRODUCT, GLOBEX, [MIGRATION]);
      expect(await store.ofCompany(ACME, [PRODUCT, OTHER_PRODUCT])).toEqual(new Map([[PRODUCT, [CHURN]], [OTHER_PRODUCT, [MIGRATION, CHURN]]]));
      expect(await store.ofCompany(ACME, [OTHER_PRODUCT])).toEqual(new Map([[OTHER_PRODUCT, [MIGRATION, CHURN]]]));
      expect(await store.ofCompany(INITECH, [PRODUCT])).toEqual(new Map());
    });

    it('never throws on a value that is not an id', async () => {
      await store.assign('nope', ACME, [CHURN]);
      await store.assign(PRODUCT, ACME, ['nope']);
      expect(await store.tagsOf(PRODUCT, 'nope')).toEqual([]);
      expect(await store.ofCompany('nope', [PRODUCT])).toEqual(new Map());
    });

    it('keeps the tags of one organization out of another (ADR-0030)', async () => {
      await store.assign(PRODUCT, ACME, [CHURN]);
      await inTenant(OTHER_TENANT_ID, async () => {
        expect(await store.tagsOf(PRODUCT, ACME)).toEqual([]);
        expect(await store.page(PRODUCT, { limit: 5 })).toEqual([]);
        expect(await store.ofCompany(ACME, [PRODUCT])).toEqual(new Map());
      });
    });
  });
}
