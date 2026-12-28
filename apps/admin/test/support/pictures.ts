import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

const directory = fileURLToPath(new URL('../../.impeccable/review/', import.meta.url));

/** With `E2E_SCREENSHOTS=1`, a picture of the screen as it is, a menu open included: `picture` resizes it, which closes the menu. */
export async function shot(page: Page, name: string): Promise<void> {
  if (process.env.E2E_SCREENSHOTS !== '1') return;
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: `${directory}${name}.png`, animations: 'disabled' });
}

/** With `E2E_SCREENSHOTS=1`, pictures of the whole page for design review (git-ignored): at a desk, on a phone and on the narrowest one, and at a desk in the dark theme. Nothing may be wider than the screen. */
export async function picture(page: Page, name: string): Promise<void> {
  if (process.env.E2E_SCREENSHOTS !== '1') return;
  mkdirSync(directory, { recursive: true });
  for (const [suffix, viewport, colorScheme] of [
    ['', { width: 1440, height: 900 }, 'light'],
    ['-mobile', { width: 390, height: 844 }, 'light'],
    ['-narrow', { width: 320, height: 720 }, 'light'],
    ['-dark', { width: 1440, height: 900 }, 'dark'],
  ] as const) {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize(viewport);
    await page.screenshot({ path: `${directory}${name}${suffix}.png`, fullPage: true, animations: 'disabled' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  }
  await page.emulateMedia({ colorScheme: null });
  await page.setViewportSize({ width: 1280, height: 720 });
}
