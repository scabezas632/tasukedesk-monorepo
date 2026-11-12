import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { message } from './support/messages';
import { openFromRail } from './support/rail';
import { seedWorkspace, signIn } from './support/seed';

/**
 * Pictures of the product «Widget» page for design review: `E2E_SCREENSHOTS=1 corepack pnpm turbo run test:e2e --filter=admin` writes them to
 * apps/admin/.impeccable/review/ (git-ignored): the page on a desktop in both variants of the preview, the dark colours, and the page on a phone.
 */
test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are taken on request (E2E_SCREENSHOTS=1)');
const directory = fileURLToPath(new URL('../.impeccable/review/', import.meta.url));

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

      const variant = page.locator('[data-option="variant"]');
      await variant.getByRole('button', { name: message('config.widget.inherit.customizeOf', { label: message('config.widget.mode.variant') }) }).click();
      await variant.getByLabel(message('config.widget.mode.variantOption.chat.label')).check();
      await page.getByRole('tab', { name: message('config.widget.preview.thread') }).click();
      await page.getByRole('tab', { name: message('config.widget.colors.dark') }).click();
      await page.screenshot({ path: `${directory}${name}-chat-dark.png`, fullPage: true });
    });
  }
});
