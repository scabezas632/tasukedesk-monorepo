import { beforeEach, describe, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { AutomationExampleSeeds } from '../../../domain/automation-rule-examples.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const RULE = '00000000-0000-7000-8000-0000000000bb';
const AT = new Date('2026-10-25T12:00:00.000Z');

/** The marks of the products that got their example rules (ADR-0085 §8), run against each adapter. */
export function automationExampleSeedsContract(make: () => Promise<{ seeds: AutomationExampleSeeds; reset: () => Promise<void> }>): void {
  describe('automation example seeds (contract)', () => {
    let seeds: AutomationExampleSeeds;

    beforeEach(async () => {
      const made = await make();
      await made.reset();
      ({ seeds } = made);
    });

    it('tells a product seeded once it is marked, by any letter case of its id', async () => {
      expect(await seeds.isSeeded(PRODUCT)).toBe(false);
      await seeds.markSeeded(PRODUCT, RULE, AT);
      expect(await seeds.isSeeded(PRODUCT.toUpperCase())).toBe(true);
      expect(await seeds.isSeeded('not-an-id')).toBe(false);
    });

    it('refuses a second mark of the product as a fault', async () => {
      await seeds.markSeeded(PRODUCT, RULE, AT);
      await expect(seeds.markSeeded(PRODUCT, RULE, AT)).rejects.toThrow();
    });

    it('sees nothing of another tenant', async () => {
      await seeds.markSeeded(PRODUCT, RULE, AT);
      expect(await inTenant(OTHER_TENANT_ID, () => seeds.isSeeded(PRODUCT))).toBe(false);
    });
  });
}
