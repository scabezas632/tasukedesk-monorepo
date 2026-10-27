import { expect, test } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

/** Automation rules of a product (ADR-0085 §10): the administrator opens the screen and sees the pre-created notice rules. */
test.describe('automation rules of a product', () => {
  test('lists pre-created customer notice rules @critical', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/automations');
    await expect(page.getByRole('heading', { level: 1, name: message('config.automations.title') })).toBeVisible();
    await expect(page.locator('[data-part="automation-rule"]').filter({ hasText: 'Acuse de recibo' })).toBeVisible();
    await expect(page.locator('[data-part="automation-rule"]').filter({ hasText: 'Aviso al derivar' })).toBeVisible();
  });
});
