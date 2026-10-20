import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

/** The product's configuration in the rail: its groups open on press (DESIGN.md, Target layout). */
export const productSection = (page: Page): Locator => page.locator('[data-part="product-section"]');

/** Opens every closed group of the product's configuration, so each of its entries is a visible link. */
export async function openProductGroups(page: Page): Promise<void> {
  await expect(productSection(page).getByRole('button').first()).toBeVisible(); // the rail fills in once the agent is known
  const closed = productSection(page).locator('button[aria-expanded="false"]');
  while ((await closed.count()) > 0) await closed.first().click();
}
