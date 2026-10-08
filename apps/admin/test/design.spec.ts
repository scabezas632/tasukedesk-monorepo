import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { agent } from './support/ports';
import { signIn } from './support/seed';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

async function box(locator: Locator): Promise<Box> {
  const found = await locator.boundingBox();
  if (found === null) throw new Error('the element has no box on the page');
  return found;
}

const overlap = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

async function openEmailHelp(page: Page): Promise<{ readonly field: Locator; readonly help: Locator }> {
  await signIn(page, agent);
  await page.goto('/platform/agents');
  await page.getByRole('button', { name: message('platform.agents.register') }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: message('platform.agents.emailHelpLabel') }).click();
  return { field: dialog.getByLabel(message('platform.agents.emailLabel')), help: dialog.locator('[data-part="content"]') };
}

test.describe('the toggletip of a field', () => {
  for (const [name, viewport] of [
    ['a desktop', { width: 1440, height: 900 }],
    ['a phone', { width: 390, height: 844 }],
  ] as const) {
    test(`never covers the field it explains, and stays on the screen, on ${name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const { field, help } = await openEmailHelp(page);
      await expect(help).toContainText(message('platform.agents.emailHelp'));
      const text = await box(help);
      expect(overlap(text, await box(field)), 'the text of the toggletip sits over the input').toBe(false);
      expect(text.x).toBeGreaterThanOrEqual(0);
      expect(text.x + text.width).toBeLessThanOrEqual(viewport.width);
    });
  }
});
