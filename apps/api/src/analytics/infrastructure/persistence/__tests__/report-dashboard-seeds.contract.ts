import { expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ReportDashboardSeeds } from '../../../domain/initial-report-dashboard.js';

const [PRODUCT, OTHER_PRODUCT, DASHBOARD] = ['00000000-0000-7000-8000-0000000000aa', '00000000-0000-7000-8000-0000000000ab', '00000000-0000-7000-8000-0000000000d1'];

/** Run by the in-memory and the Mongo marks. */
export function reportDashboardSeedsContract(make: () => ReportDashboardSeeds): void {
  it('marks a product once, in its tenant, and finds it by its id in any letter case', async () => {
    const seeds = make();
    await inTenant(TEST_TENANT_ID, async () => {
      expect(await seeds.isSeeded(PRODUCT)).toBe(false);
      await seeds.markSeeded(PRODUCT, DASHBOARD, new Date('2026-12-31T12:00:00.000Z'));
      expect(await seeds.isSeeded(PRODUCT.toUpperCase())).toBe(true);
      expect(await seeds.isSeeded(OTHER_PRODUCT)).toBe(false);
      expect(await seeds.isSeeded('not-an-id')).toBe(false);
      await expect(seeds.markSeeded(PRODUCT, DASHBOARD, new Date())).rejects.toThrow();
    });
    expect(await inTenant(OTHER_TENANT_ID, () => seeds.isSeeded(PRODUCT))).toBe(false);
  });
}
