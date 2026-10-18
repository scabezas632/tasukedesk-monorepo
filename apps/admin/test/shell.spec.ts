import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

const rail = (page: Page): Locator => page.locator('#rail');
const menuButton = (page: Page): Locator => page.getByRole('button', { name: message('shell.menu') });
const scrim = (page: Page): Locator => page.locator('.shell__scrim');

test.describe('the navigation drawer of a phone', () => {
  test('is closed on load, opens over a backdrop, and closes on a link, on a tap outside and on Escape @critical', async ({ page }) => {
    const world = await seedWorkspace();
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, world.agent);

    await test.step('closed when the page loads, whatever the way in', async () => {
      await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
      await expect(rail(page)).toBeHidden();
      await expect(scrim(page)).toHaveCount(0);
    });

    await test.step('opens over a backdrop', async () => {
      await menuButton(page).click();
      await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'true');
      await expect(rail(page)).toBeVisible();
      await expect(scrim(page)).toBeVisible();
    });

    await test.step('a tap outside closes it', async () => {
      await page.mouse.click(385, 500); // the strip of the page the drawer leaves free
      await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
      await expect(rail(page)).toBeHidden();
    });

    await test.step('choosing a place closes it, and the place is shown', async () => {
      await menuButton(page).click();
      await rail(page).getByRole('link', { name: message('shell.queue.discarded') }).click();
      await expect(page).toHaveURL(/\/discarded/);
      await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
      await expect(rail(page)).toBeHidden();
    });

    await test.step('Escape closes it', async () => {
      await menuButton(page).click();
      await expect(rail(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
      await expect(rail(page)).toBeHidden();
    });
  });

  // V7: crossing the breakpoint (a rotated tablet, a resized window) used to slide the rail out of view over 150 ms, so it was caught half open. Only the user's own opening animates it.
  test('does not slide when the window crosses the breakpoint, and slides once the user has opened it', async ({ page }) => {
    const world = await seedWorkspace();
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    await page.setViewportSize({ width: 390, height: 844 });
    const transition = (): Promise<string> => rail(page).evaluate((element) => getComputedStyle(element).transitionDuration);
    await expect(rail(page)).toBeHidden();
    expect(await transition()).toBe('0s');
    await menuButton(page).click();
    await expect(rail(page)).toBeVisible();
    expect(await transition()).not.toBe('0s');
  });
});

test.describe('the rail', () => {
  test('has a thin scrollbar in the rail colours, not the one the page has on the light canvas', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    const rail = page.locator('.shell__rail');
    await expect(rail).toBeVisible();
    const scrollbar = await rail.evaluate((element) => {
      const style = getComputedStyle(element);
      return { width: style.scrollbarWidth, color: style.scrollbarColor, page: getComputedStyle(document.documentElement).scrollbarColor };
    });
    expect(scrollbar.width).toBe('thin');
    expect(scrollbar.color).not.toBe(scrollbar.page);
    expect(scrollbar.color).toMatch(/transparent|rgba\(0, 0, 0, 0\)$/);
  });
});
