import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { openFromRail } from './support/rail';
import { seedWorkspace, signIn } from './support/seed';

/**
 * ADR-0107 §22 through the panel, on the real API: the organization's administrator opens «Apariencia del widget» from the rail, changes the dark accent, saves
 * it and finds it inherited on a product's «Widget» page; a change that leaves a product that inherits it below the recommended contrast is saved (ADR-0119)
 * with a warning that lists that product and links to its page.
 *
 * The organization is one for the whole run, so this file runs its tests one after the other, touches the dark palette only (the product page's tests work on the
 * light one), and puts the organization back to the Tasuke defaults before and after each test, so a colour saved below the contrast never outlives its test.
 */
test.describe.configure({ mode: 'serial' });

const ACCENT = message('config.widget.colors.role.accent.label');
const darkAccent = (page: Page): Locator => page.locator('[data-option="colors.dark.accent"]');
const save = (page: Page): Locator => page.getByRole('button', { name: message('config.widget.save') });
const darkTab = (page: Page): Locator => page.getByRole('tab', { name: message('config.widget.colors.dark') });
/** A dark surface a little lighter than the Tasuke one: the dark accent #7c88c8 passes on the Tasuke surface (5.25:1) and fails on this one (3.68:1). */
const LIGHTER_DARK_SURFACE = '#2a3350';

const resetOrganization = async (): Promise<void> => {
  await (await platformAdminClient()).organizationWidgetAppearanceConfigure({});
};
test.beforeEach(resetOrganization);
test.afterEach(resetOrganization);

async function organizationAdmin(page: Page) {
  const world = await seedWorkspace();
  await (await platformAdminClient()).agentsMarkPlatformAdmin(world.agent.id);
  await signIn(page, world.agent);
  return world;
}

async function typeDarkAccent(page: Page, color: string): Promise<void> {
  await darkTab(page).click();
  await darkAccent(page).getByRole('button', { name: message('config.widget.inherit.customizeOf', { label: ACCENT }) }).click();
  const field = darkAccent(page).getByLabel(ACCENT, { exact: true });
  await field.fill(color);
  await field.press('Tab');
}

test.describe('the organization\'s «Apariencia del widget» page', () => {
  test('changes the dark accent, saves it, and a product inherits it @critical', async ({ page }) => {
    await organizationAdmin(page);
    await openFromRail(page, 'platform', 'widgetAppearance');
    await expect(page.getByRole('heading', { level: 1, name: message('config.orgWidget.title') })).toBeVisible();
    await expect(page.getByText(message('config.orgWidget.description'))).toBeVisible();
    await expect(page.locator('[data-option="colors.light.accent"]')).toContainText(message('config.widget.inherit.default'));
    await expect(page.locator('[data-part="widget-preview"]')).toContainText(message('config.orgWidget.previewName'));

    await test.step('the radius field is as wide as a short number, not the card', async () => {
      const radius = page.locator('[data-option="radius"]');
      const label = message('config.widget.shape.radius');
      await radius.getByRole('button', { name: message('config.widget.inherit.customizeOf', { label }) }).click();
      const field = await radius.getByLabel(label, { exact: true }).boundingBox();
      const card = await page.locator('[data-card="shape"]').boundingBox();
      expect(field?.width ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(8 * 16 + 1);
      expect(card?.width ?? 0).toBeGreaterThan(300);
      await radius.getByRole('button', { name: message('config.widget.inherit.useDefaultOf', { label }) }).click();
      await expect(save(page)).toBeDisabled();
    });

    await test.step('saves the dark accent', async () => {
      await typeDarkAccent(page, '#c4b5fd');
      await expect(page.locator('[data-part="preview-drawing"]')).toHaveAttribute('style', /--w-accent: #c4b5fd/);
      await save(page).click();
      await expect(page.getByRole('status').filter({ hasText: message('config.widget.saved') })).toBeVisible();
      await expect(save(page)).toBeDisabled();
    });

    await test.step('the product\'s «Widget» page shows it inherited from the organization', async () => {
      await openFromRail(page, 'product', 'widget');
      await expect(page.getByRole('heading', { level: 1, name: message('config.widget.title') })).toBeVisible();
      await darkTab(page).click();
      await expect(darkAccent(page)).toContainText(message('config.widget.inherit.organization'));
      await expect(darkAccent(page)).toContainText('#c4b5fd');
    });
  });

  test('saves a change that leaves an inheriting product below the recommended contrast, and warns with that product listed and a link to its page', async ({ page }) => {
    const world = await organizationAdmin(page);
    await world.asAgent.productsConfigureWidgetAppearance(world.productId, { colors: { dark: { surface: LIGHTER_DARK_SURFACE } } });
    const productName = `Producto ${world.prefix}`;
    await page.goto('/platform/widget-appearance');
    await typeDarkAccent(page, '#7c88c8');
    await save(page).click();

    await expect(page.getByRole('status').filter({ hasText: message('config.widget.saved') })).toBeVisible();
    await expect(save(page)).toBeDisabled(); // saved, never refused
    await expect(page.locator('[data-part="widget-refusal"]')).toHaveCount(0);
    const warning = page.locator('[data-part="product-warnings"]');
    await expect(warning).toContainText(message('config.orgWidget.productWarnings.text'));
    const listed = warning.locator('[data-part="product-warning"]').filter({ hasText: productName });
    await expect(listed).toContainText(message('config.orgWidget.productWarnings.pair', { pair: message('config.widget.colors.pair.accent/surface'), theme: message('config.widget.colors.dark').toLowerCase() }));
    const link = listed.getByRole('link', { name: productName, exact: true });
    await expect(link).toHaveAttribute('href', `/product/widget?product=${world.productId}`);

    await page.reload();
    await darkTab(page).click();
    await expect(darkAccent(page).getByLabel(ACCENT, { exact: true })).toHaveValue('#7c88c8'); // it was saved
    await page.locator('[data-part="product-warning"]').filter({ hasText: productName }).getByRole('link', { name: productName, exact: true }).click();
    await expect(page).toHaveURL(/\/product\/widget(\?|$)/);
    await expect(page.getByRole('heading', { level: 1, name: message('config.widget.title') })).toBeVisible();
    await darkTab(page).click();
    const surface = message('config.widget.colors.role.surface.label');
    await expect(page.locator('[data-option="colors.dark.surface"]').getByLabel(surface, { exact: true })).toHaveValue(LIGHTER_DARK_SURFACE); // the product it opened in
    await expect(darkAccent(page)).toContainText('#7c88c8'); // inherited from the organization
    await expect(darkAccent(page).locator('[data-part="contrast-warning"]')).toContainText(message('config.widget.colors.pair.accent/surface'));
  });
});
