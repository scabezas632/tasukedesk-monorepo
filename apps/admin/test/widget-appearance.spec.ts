import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { openFromRail } from './support/rail';
import { seedWorkspace, signIn } from './support/seed';

/**
 * ADR-0107 §17, §20, §22 and ADR-0119 through the panel, on the real API: the product administrator opens «Widget» from the rail, customizes the light accent, sees
 * the preview repaint before saving, saves it, finds it after a reload, then makes it inherit again; a colour below the recommended contrast is saved with its
 * warning. Each test seeds its own product, so nothing leaks between runs.
 */
const ACCENT = message('config.widget.colors.role.accent.label');
const accentOption = (page: Page): Locator => page.locator('[data-option="colors.light.accent"]');
const drawing = (page: Page): Locator => page.locator('[data-part="preview-drawing"]');
const save = (page: Page): Locator => page.getByRole('button', { name: message('config.widget.save') });

test.describe('the «Widget» page of a product', () => {
  test('customizes the accent with a live preview, keeps it after a reload, and inherits it back @critical', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await openFromRail(page, 'product', 'widget');
    await expect(page.getByRole('heading', { level: 1, name: message('config.widget.title') })).toBeVisible();
    await expect(accentOption(page)).toContainText(message('config.widget.inherit.default'));
    await expect(save(page)).toBeDisabled();
    const inheritedAccent = /--w-accent: (#[0-9a-f]{6})/.exec((await drawing(page).getAttribute('style')) ?? '')?.[1];
    expect(inheritedAccent).toBeDefined();

    await test.step('the preview follows the unsaved accent', async () => {
      await accentOption(page).getByRole('button', { name: message('config.widget.inherit.customizeOf', { label: ACCENT }) }).click();
      const field = accentOption(page).getByLabel(ACCENT, { exact: true });
      await expect(field).toBeFocused();
      await field.fill('#0f766e');
      await field.press('Tab');
      await expect(drawing(page)).toHaveAttribute('style', /--w-accent: #0f766e/);
      await expect(drawing(page)).toHaveAttribute('style', /--w-header-bg: #0f766e/);
      await expect(page.getByText(message('config.widget.unsaved'), { exact: true })).toBeVisible();
    });

    await test.step('saves it, and the reload shows it as the product\'s own', async () => {
      await save(page).click();
      await expect(page.getByRole('status').filter({ hasText: message('config.widget.saved') })).toBeVisible();
      await expect(save(page)).toBeDisabled();
      await page.reload();
      await expect(accentOption(page).getByLabel(ACCENT, { exact: true })).toHaveValue('#0f766e');
      await expect(drawing(page)).toHaveAttribute('style', /--w-accent: #0f766e/);
    });

    await test.step('inherits it again, saved and read back', async () => {
      await accentOption(page).getByRole('button', { name: message('config.widget.inherit.resetOf', { label: ACCENT }) }).click();
      await save(page).click();
      await expect(page.getByRole('status').filter({ hasText: message('config.widget.saved') })).toBeVisible();
      await page.reload();
      await expect(accentOption(page)).toContainText(message('config.widget.inherit.default'));
      await expect(drawing(page)).toHaveAttribute('style', new RegExp(`--w-accent: ${inheritedAccent ?? 'none'}`));
    });
  });

  test('saves a colour below the recommended contrast, keeps its warning after a reload, and offers the closest passing one', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await openFromRail(page, 'product', 'widget');
    const edge = page.locator('[data-option="colors.light.edge"]');
    const label = message('config.widget.colors.role.edge.label');
    await edge.getByRole('button', { name: message('config.widget.inherit.customizeOf', { label }) }).click();
    await edge.getByLabel(label, { exact: true }).fill('#f4f4f4');
    await save(page).click();

    await expect(page.getByRole('status').filter({ hasText: message('config.widget.saved') })).toBeVisible(); // ADR-0119: saved, never refused
    await expect(page.locator('[data-part="widget-refusal"]')).toHaveCount(0);
    await expect(page.locator('[data-part="widget-contrast-warnings"]')).toContainText(message('config.widget.colors.warnings'));
    const state = edge.locator('[data-part="state"]');
    await expect(state).toHaveAttribute('data-state', 'warn');
    await expect(state).toContainText(message('config.widget.colors.pair.edge/surface'));
    await expect(edge.getByLabel(label, { exact: true })).not.toHaveAttribute('aria-invalid', 'true');

    await page.reload();
    await expect(edge.getByLabel(label, { exact: true })).toHaveValue('#f4f4f4');
    await expect(edge.locator('[data-part="state"]')).toHaveAttribute('data-state', 'warn');
    await edge.locator('[data-part="suggest"]').click();
    await expect(page.locator('[data-part="widget-recheck"]')).toBeVisible();
    await save(page).click();
    await expect(page.getByRole('status').filter({ hasText: message('config.widget.saved') })).toBeVisible();
    await expect(edge.locator('[data-part="state"]')).toHaveAttribute('data-state', 'pass');
    await expect(page.locator('[data-part="widget-contrast-warnings"]')).toHaveCount(0);
  });
});

/** ADR-0185: the category of Tasu, on the product's own «Marca» page. The organization's, which the whole panel wears, is of the unit tests: every test here shares that organization. */
test('a product chooses the category of Tasu, sees it before saving, and keeps it after a reload', async ({ page }) => {
  const world = await seedWorkspace();
  await signIn(page, world.agent);
  await page.goto('/product/brand');
  const label = message('config.brand.tasu.categoryLabel');
  const option = page.locator('[data-option="tasuCategory"]');
  await expect(option).toContainText(message('config.brand.tasu.category.general.label'));
  await option.getByRole('button', { name: message('config.widget.inherit.customizeOf', { label }) }).click();
  const construction = option.getByRole('group', { name: label }).getByRole('radio', { name: message('config.brand.tasu.category.construction.label') });
  await construction.check();
  const drawn = page.locator('[data-part="preview-tasu"]');
  await expect(drawn).toHaveAttribute('src', '/brand/tasu-inbox-zero-construction.webp');
  await expect.poll(() => drawn.evaluate((image: HTMLImageElement) => image.naturalWidth), 'its picture is there').toBeGreaterThan(0);

  await save(page).click();
  await expect(page.getByRole('status').filter({ hasText: message('config.brand.saved') })).toBeVisible();
  await page.reload();
  await expect(construction).toBeChecked();
  expect((await world.asAgent.productBrandShow(world.productId)).options).toEqual({ tasuCategory: 'construction' });
});
