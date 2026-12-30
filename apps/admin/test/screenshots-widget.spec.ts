import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { picture } from './support/pictures';
import { openFromRail } from './support/rail';
import { seedWorkspace, signIn } from './support/seed';

/**
 * Pictures of the product «Widget» page for design review: `E2E_SCREENSHOTS=1 corepack pnpm turbo run test:e2e --filter=admin` writes them to
 * apps/admin/.impeccable/review/ (git-ignored), or to `E2E_SCREENSHOTS_DIR` when set: the page on a desktop with everything inherited, with some options
 * customized, in the chat variant with the dark colours, and the page on a phone.
 */
test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are taken on request (E2E_SCREENSHOTS=1)');
const directory = process.env.E2E_SCREENSHOTS_DIR === undefined ? fileURLToPath(new URL('../.impeccable/review/', import.meta.url)) : `${process.env.E2E_SCREENSHOTS_DIR.replace(/\/$/, '')}/`;

test.describe('screenshots of the product «Widget» page', () => {
  for (const [name, viewport] of [
    ['admin-widget', { width: 1440, height: 900 }],
    ['admin-widget-mobile', { width: 390, height: 844 }],
  ] as const) {
    test(`the page, on ${name === 'admin-widget' ? 'a desktop' : 'a phone'}`, async ({ page }) => {
      mkdirSync(directory, { recursive: true });
      await page.setViewportSize(viewport);
      const world = await seedWorkspace();
      await signIn(page, world.agent);
      if (viewport.width < 768) await page.goto('/product/widget');
      else await openFromRail(page, 'product', 'widget');
      await expect(page.locator('[data-part="widget-preview"]')).toBeVisible();
      await page.screenshot({ path: `${directory}${name}.png`, fullPage: true });
      if (name !== 'admin-widget') return;

      await page.locator('[data-part="colors-customize"]').click();
      const radius = page.locator('[data-option="radius"]');
      await radius.getByRole('button', { name: message('config.widget.inherit.customizeOf', { label: message('config.widget.shape.radius') }) }).click();
      await radius.getByLabel(message('config.widget.shape.radius'), { exact: true }).fill('16');
      await expect(page.getByText(message('config.widget.unsaved'), { exact: true })).toBeVisible();
      await page.screenshot({ path: `${directory}${name}-custom.png`, fullPage: true });

      const variant = page.locator('[data-option="variant"]');
      await variant.getByRole('button', { name: message('config.widget.inherit.customizeOf', { label: message('config.widget.mode.variant') }) }).click();
      await variant.getByLabel(message('config.widget.mode.variantOption.chat.label')).check();
      await page.getByRole('tab', { name: message('config.widget.preview.thread'), exact: true }).click();
      await page.getByRole('tab', { name: message('config.widget.colors.dark') }).click();
      await page.screenshot({ path: `${directory}${name}-chat-dark.png`, fullPage: true });
    });
  }
});

/**
 * Pictures of the organization's «Apariencia del widget» page (ADR-0107 §22): everything at the Tasuke value on a desktop and on a phone, and the refusal of a
 * change that would break a product that inherits it. Nothing is saved: the refusal leaves the organization as it was.
 */
test.describe('screenshots of the organization «Apariencia del widget» page', () => {
  for (const [name, viewport] of [
    ['admin-org-widget', { width: 1440, height: 900 }],
    ['admin-org-widget-mobile', { width: 390, height: 844 }],
  ] as const) {
    test(`the page, on ${name === 'admin-org-widget' ? 'a desktop' : 'a phone'}`, async ({ page }) => {
      mkdirSync(directory, { recursive: true });
      await page.setViewportSize(viewport);
      const world = await seedWorkspace();
      await (await platformAdminClient()).agentsMarkPlatformAdmin(world.agent.id);
      await signIn(page, world.agent);
      if (viewport.width < 768) await page.goto('/platform/widget-appearance');
      else await openFromRail(page, 'platform', 'widgetAppearance');
      await expect(page.locator('[data-part="widget-preview"]')).toBeVisible();
      await page.screenshot({ path: `${directory}${name}.png`, fullPage: true });
      if (name !== 'admin-org-widget') return;

      // A product with a lighter dark surface, which the dark accent #7c88c8 would leave without contrast.
      await world.asAgent.productsConfigureWidgetAppearance(world.productId, { colors: { dark: { surface: '#2a3350' } } });
      await page.getByRole('tab', { name: message('config.widget.colors.dark') }).click();
      const accent = page.locator('[data-option="colors.dark.accent"]');
      const label = message('config.widget.colors.role.accent.label');
      await accent.getByRole('button', { name: message('config.widget.inherit.customizeOf', { label }) }).click();
      await accent.getByLabel(label, { exact: true }).fill('#7c88c8');
      await page.getByRole('button', { name: message('config.widget.save') }).click();
      await expect(page.locator('[data-part="broken-product"]').first()).toBeVisible();
      await page.screenshot({ path: `${directory}${name}-breaks.png`, fullPage: true });
    });
  }
});

/** Pictures of «Marca» with the highlight of the academy (ADR-0182 §1): the cover it marks, and the warning of one that is hard to see over the header. */
test('screenshots of the product «Marca» page with a highlight', async ({ page }) => {
  const world = await seedWorkspace();
  await signIn(page, world.agent);
  await page.goto('/product/brand');
  const option = page.locator('[data-option="colors.light.highlight"]');
  const label = message('config.widget.colors.role.highlight.label');
  await expect(option).toContainText(message('config.widget.colors.role.highlight.none'));
  await option.getByRole('button', { name: message('config.widget.inherit.customizeOf', { label }) }).click();
  await expect(page.locator('[data-part="academy-drawing"]')).toBeVisible();
  await picture(page, 'admin-brand-highlight');
  await option.getByLabel(label, { exact: true }).fill('#334155');
  await page.getByRole('button', { name: message('config.widget.save') }).click();
  await expect(page.locator('[data-part="widget-contrast-warnings"]')).toBeVisible();
  await option.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${directory}admin-brand-highlight-field.png` });
  await picture(page, 'admin-brand-highlight-warning');
});

/**
 * Pictures of the category of Tasu (ADR-0185): the card of «Marca» on a desktop, in dark and on a phone, and the panel that wears the one of the organization,
 * after the sign-in and before it. The organization goes back to what it was, for whatever runs after.
 */
test('screenshots of the category of Tasu', async ({ page }) => {
  const admin = await platformAdminClient();
  const world = await seedWorkspace();
  await admin.agentsMarkPlatformAdmin(world.agent.id);
  await signIn(page, world.agent);
  const { options: before } = await admin.organizationBrandRead();
  const option = page.locator('[data-option="tasuCategory"]');
  const label = message('config.brand.tasu.categoryLabel');
  try {
    await page.goto('/platform/brand');
    await option.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${directory}admin-brand-tasu-inherited.png` });
    await option.getByRole('button', { name: message('config.widget.inherit.customizeOf', { label }) }).click();
    await option.getByRole('radio', { name: message('config.brand.tasu.category.construction.label') }).check();
    await option.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${directory}admin-brand-tasu.png` });
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await page.screenshot({ path: `${directory}admin-brand-tasu-dark.png`, animations: 'disabled' });
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    await page.setViewportSize({ width: 390, height: 844 });
    await option.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${directory}admin-brand-tasu-mobile.png`, animations: 'disabled' });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByRole('button', { name: message('config.widget.save') }).click();
    await expect(page.getByRole('status').filter({ hasText: message('config.brand.saved') })).toBeVisible();

    await page.goto('/inbox?q=XXX-1');
    await expect(page.locator('[data-part="tasu"]').first()).toHaveAttribute('src', /-construction\.webp$/);
    await page.screenshot({ path: `${directory}admin-tasu-worn.png` });
    await page.context().clearCookies();
    await page.goto('/login');
    await expect(page.locator('[data-part="tasu"]').first()).toHaveAttribute('src', /-construction\.webp$/);
    await page.screenshot({ path: `${directory}admin-tasu-login.png` });
  } finally {
    await admin.organizationBrandConfigure(before);
  }
});
