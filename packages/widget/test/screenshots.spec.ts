import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { copy, expect, test } from './support/fixtures.ts';
import type { Page } from '@playwright/test';

/**
 * Pictures for design review, not assertions about behavior: `E2E_SCREENSHOTS=1 corepack pnpm turbo run test:e2e
 * --filter=@tasuke/widget` writes them to packages/widget/.impeccable/review/ (git-ignored), or to WIDGET_SHOTS_DIR. They use
 * the demo host page and its seeded demo customer (dev/demo-seed.ts): Tasuke defaults, and the fictional «Ruta Cargo» theme
 * with the brand layer off.
 */
test.skip(process.env['E2E_SCREENSHOTS'] !== '1', 'screenshots are taken on request (E2E_SCREENSHOTS=1)');
const directory = process.env['WIDGET_SHOTS_DIR'] ?? fileURLToPath(new URL('../.impeccable/review/', import.meta.url));

const viewports = { desktop: { width: 1280, height: 860 }, phone: { width: 390, height: 844 } } as const;
const looks = { default: '', themed: '&theme=cargo&brand=off' } as const;

async function openLauncher(page: Page, query: string): Promise<void> {
  await page.goto(`/?customer=demo-customer${query}`);
  await page.locator('tasuke-launcher').getByRole('button', { name: copy('launcher.open') }).click();
  await expect(page.locator('tasuke-launcher [part~="ticket"]').first()).toBeVisible();
}

test.beforeAll(() => mkdirSync(directory, { recursive: true }));

for (const [device, viewport] of Object.entries(viewports)) {
  for (const [look, query] of Object.entries(looks)) {
    test(`${device}, ${look}: the list and a request in the launcher`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openLauncher(page, query);
      await page.waitForTimeout(300); // the opening animation; a picture, not an assertion
      await page.screenshot({ path: `${directory}/${device}-${look}-list.png` });
      await page.locator('tasuke-launcher').getByRole('button', { name: /OBR-1003/ }).click();
      await expect(page.locator('tasuke-launcher [part~="letter-support"]')).toBeVisible();
      await page.screenshot({ path: `${directory}/${device}-${look}-thread.png` });
    });
  }
}

test('desktop, default: the new request form and the empty list with Tasu', async ({ page }) => {
  await page.setViewportSize(viewports.desktop);
  await page.goto('/?customer=nobody-yet');
  const launcher = page.locator('tasuke-launcher');
  await launcher.getByRole('button', { name: copy('launcher.open') }).click();
  await expect(launcher.getByText(copy('myTickets.emptyTitle'))).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${directory}/desktop-default-empty.png` });
  await launcher.getByRole('button', { name: copy('myTickets.newTicket') }).click();
  await page.screenshot({ path: `${directory}/desktop-default-new.png` });
});
