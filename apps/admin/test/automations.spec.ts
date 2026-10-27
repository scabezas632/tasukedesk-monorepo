import { expect, test } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

/** Automation rules of a product (ADR-0085 §10): list, editor and run history. */
test.describe('automation rules of a product', () => {
  test('lists pre-created customer notice rules @critical', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/automations');
    await expect(page.getByRole('heading', { level: 1, name: message('config.automations.title') })).toBeVisible();
    await expect(page.locator('[data-part="automation-rule"]').filter({ hasText: 'Acuse de recibo' })).toBeVisible();
    await expect(page.locator('[data-part="automation-rule"]').filter({ hasText: 'Aviso al derivar' })).toBeVisible();
  });

  test('creates a new event rule from the editor', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/automations');
    await expect(page.getByRole('heading', { level: 1, name: message('config.automations.title') })).toBeVisible();
    const ruleName = `Regla E2E ${world.prefix}`;

    await page.getByRole('button', { name: message('config.automations.add') }).click();
    const editor = page.locator('[data-part="automation-rule-editor"]');
    await expect(editor).toBeVisible();
    await editor.getByLabel(message('config.automations.editor.name')).fill(ruleName);
    await editor.getByRole('button', { name: message('common.save') }).click();
    await expect(editor).toHaveCount(0);
    const row = page.locator('[data-part="automation-rule"]').filter({ hasText: ruleName });
    await expect(row).toBeVisible();
    await expect(row.locator('[data-enabled="false"]')).toBeVisible();
  });

  test('opens run history for a rule', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/automations');
    await expect(page.getByRole('heading', { level: 1, name: message('config.automations.title') })).toBeVisible();
    const row = page.locator('[data-part="automation-rule"]').filter({ hasText: 'Acuse de recibo' });
    await row.getByRole('button', { name: message('config.automations.runs.open') }).click();
    await expect(page.getByText(message('config.automations.runs.none'))).toBeVisible();
    await expect(page.getByRole('heading', { name: message('config.automations.runs.title', { name: 'Acuse de recibo' }) })).toBeVisible();
  });
});
