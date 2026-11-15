import { beforeEach, describe, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { AutomationNoticeRuleSeeds } from '../../../domain/automation-notice-rules.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const RULES = { acknowledgementRuleId: '00000000-0000-7000-8000-0000000000b1', escalationNoticeRuleId: '00000000-0000-7000-8000-0000000000b2' };
const PRODUCT_CHANGE = { moveNoticeRuleId: '00000000-0000-7000-8000-0000000000b3', splitNoticeRuleId: '00000000-0000-7000-8000-0000000000b4' };
const AT = new Date('2026-10-25T12:00:00.000Z');

/** The marks of the products that got their pre-created notice rules (ADR-0085 §9), run against each adapter. */
export function automationNoticeRuleSeedsContract(make: () => Promise<{ seeds: AutomationNoticeRuleSeeds; reset: () => Promise<void> }>): void {
  describe('automation notice rule seeds (contract)', () => {
    let seeds: AutomationNoticeRuleSeeds;

    beforeEach(async () => {
      const made = await make();
      await made.reset();
      ({ seeds } = made);
    });

    it('tells a product seeded once it is marked, by any letter case of its id, with the rules it got', async () => {
      expect(await seeds.isSeeded(PRODUCT)).toBe(false);
      expect(await seeds.seededRulesOf(PRODUCT)).toBeUndefined();
      await seeds.markSeeded(PRODUCT, RULES, AT);
      expect(await seeds.isSeeded(PRODUCT.toUpperCase())).toBe(true);
      expect(await seeds.seededRulesOf(PRODUCT.toUpperCase())).toEqual(RULES);
      expect(await seeds.isSeeded('not-an-id')).toBe(false);
      expect(await seeds.seededRulesOf('not-an-id')).toBeUndefined();
    });

    it('refuses a second mark of the product as a fault', async () => {
      await seeds.markSeeded(PRODUCT, RULES, AT);
      await expect(seeds.markSeeded(PRODUCT, RULES, AT)).rejects.toThrow();
    });

    // ADR-0095 sections 6 and 10: the mark gains the ids of «Aviso al mover» and «Aviso al dividir», once.
    it('adds the rules of a move and a split to a product\'s mark once, by any letter case of its id', async () => {
      await seeds.markSeeded(PRODUCT, RULES, AT);
      expect(await seeds.hasProductChangeRules(PRODUCT)).toBe(false);
      await seeds.markProductChangeSeeded(PRODUCT.toUpperCase(), PRODUCT_CHANGE, AT);
      expect(await seeds.hasProductChangeRules(PRODUCT.toUpperCase())).toBe(true);
      expect(await seeds.seededRulesOf(PRODUCT)).toEqual(RULES);
      await expect(seeds.markProductChangeSeeded(PRODUCT, PRODUCT_CHANGE, AT)).rejects.toThrow();
      expect(await seeds.hasProductChangeRules('not-an-id')).toBe(false);
    });

    it('refuses to add them to a product that has no mark: its earlier rules come first', async () => {
      await expect(seeds.markProductChangeSeeded(PRODUCT, PRODUCT_CHANGE, AT)).rejects.toThrow();
      expect(await seeds.hasProductChangeRules(PRODUCT)).toBe(false);
    });

    it('sees nothing of another tenant', async () => {
      await seeds.markSeeded(PRODUCT, RULES, AT);
      expect(await inTenant(OTHER_TENANT_ID, () => seeds.isSeeded(PRODUCT))).toBe(false);
      expect(await inTenant(OTHER_TENANT_ID, () => seeds.seededRulesOf(PRODUCT))).toBeUndefined();
      await seeds.markProductChangeSeeded(PRODUCT, PRODUCT_CHANGE, AT);
      expect(await inTenant(OTHER_TENANT_ID, () => seeds.hasProductChangeRules(PRODUCT))).toBe(false);
    });
  });
}
