import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { SECTIONS } from '../app/utils/navigation';
import { productSection, sectionNav } from './support/rail';
import { seedWorkspace, signIn } from './support/seed';

const row = (page: Page) => page.locator('[data-part="section-row"]');
const scopeName = (page: Page) => page.locator('[data-part="section-scope"]');
const sectionSelect = (page: Page) => page.locator('[data-part="section-select"] select');
const title = (page: Page) => page.locator('.cfg > .cfg__head h1');

/** Pages with a section row and pages without one. */
const PAGES = ['/product/statuses', '/product/workflow', '/product/sla', '/product/teams', '/product/identity', '/platform/identity-providers', '/platform/agents', '/companies'];

async function adminWorkspace(page: Page): Promise<Awaited<ReturnType<typeof seedWorkspace>>> {
  const world = await seedWorkspace();
  await (await platformAdminClient()).agentsMarkPlatformAdmin(world.agent.id);
  await signIn(page, world.agent);
  return world;
}

const sideways = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/**
 * The pages of a section in one row above the title (DESIGN.md, Sections and sub-navigation, 2026-11-05). The title starts at one x and the content ends at one edge, with or without
 * the row; the row stays pinned and never covers the focused control.
 */
test.describe('the row of a section', () => {
  test.describe.configure({ timeout: 180_000 });

  for (const [width, height, left, content] of [[1440, 900, 224, 1192], [1024, 768, 224, 776], [768, 1024, 24, 720]] as const) {
    test(`the title starts at x=${left.toString()} and the content is ${content.toString()} px wide at ${width.toString()}, with or without the row`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await adminWorkspace(page);
      for (const path of PAGES) {
        await page.goto(path);
        await expect(title(page), path).toBeVisible();
        const box = await page.locator('.cfg > .cfg__head').boundingBox();
        expect.soft(Math.round((await title(page).boundingBox())?.x ?? 0), `the title of ${path}`).toBe(left);
        expect.soft(Math.round(box?.width ?? 0), `the content of ${path}`).toBe(content);
      }
    });
  }

  test('reads the section first in bold, then its links, then the product at the end; it is not a set of tabs', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const world = await adminWorkspace(page);
    await page.goto('/product/workflow');
    await expect(title(page)).toBeVisible();
    await expect(page.locator('[data-part="context"]'), 'the context line goes').toHaveCount(0);

    const name = sectionNav(page).locator('[data-part="section-name"]');
    await expect(name).toHaveText(message('shell.product.sections.tickets'));
    expect(await name.evaluate((element) => Number(getComputedStyle(element).fontWeight))).toBeGreaterThanOrEqual(700);
    const product = (await world.asAgent.productsGet(world.productId)).name;
    await expect(scopeName(page)).toHaveText(product);

    const links = sectionNav(page).getByRole('link');
    await expect(links, 'the pages of Tickets, in the order of SECTIONS').toHaveText(['statuses', 'workflow', 'topics', 'form', 'tags', 'sla', 'automations'].map((entry) => message(`shell.product.${entry}`)));
    const nameBox = await name.boundingBox();
    const scopeBox = await scopeName(page).boundingBox();
    const titleBox = await title(page).boundingBox();
    const rowBox = await row(page).boundingBox();
    expect(Math.round(nameBox?.x ?? 0), 'the row starts with the title').toBe(Math.round(titleBox?.x ?? -1));
    expect(Math.round((scopeBox?.x ?? 0) + (scopeBox?.width ?? 0)), 'the product ends at the content edge').toBe(1416);
    expect((rowBox?.y ?? 0) + (rowBox?.height ?? 0), 'above the title').toBeLessThanOrEqual(titleBox?.y ?? 0);
    for (const box of await links.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().toJSON() as DOMRect))) {
      expect(box.height, 'a link is at least 44 px high').toBeGreaterThanOrEqual(44);
      expect(box.y, 'one line').toBe((await links.first().boundingBox())?.y);
    }

    const current = sectionNav(page).locator('a[aria-current="page"]');
    await expect(current).toHaveText(message('shell.product.workflow'));
    const seen = await current.evaluate((element) => {
      const style = getComputedStyle(element);
      const dot = getComputedStyle(element, '::before');
      return { weight: Number(style.fontWeight), dotWidth: dot.width, dotHeight: dot.height, edge: style.borderBottomStyle, line: style.textDecorationLine };
    });
    expect(seen).toEqual({ weight: 700, dotWidth: '6px', dotHeight: '6px', edge: 'none', line: 'none' });
    await expect(sectionNav(page).locator('[role="tab"], [role="tablist"]'), 'no tabs in the row').toHaveCount(0);
    await expect(page.getByRole('tab').first(), 'the tabs of the page stay under the title').toBeVisible();
  });

  test('a page with no row keeps its context line, the only place that names its product', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await adminWorkspace(page);
    await page.goto('/product/teams');
    await expect(title(page)).toBeVisible();
    await expect(row(page)).toHaveCount(0);
    await expect(page.locator('[data-part="context"]')).toBeVisible();
  });

  test('a page of the organization names the organization at the end of the row', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await adminWorkspace(page);
    await page.goto('/platform/identity-providers');
    await expect(title(page)).toBeVisible();
    await expect(scopeName(page)).toHaveText(message('shell.platform.title'));
    await expect(page.locator('[data-part="context"]')).toHaveCount(0);
  });

  for (const [width, height, top] of [[1440, 500, 8], [1024, 500, 8], [768, 500, 56]] as const) {
    test(`stays pinned with no shadow while the page scrolls at ${width.toString()} px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await adminWorkspace(page);
      await page.goto('/product/sla');
      await expect(page.locator('[data-part="sla-form"]')).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, 300));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(300);
      const box = await row(page).boundingBox();
      expect(Math.round(box?.y ?? -1)).toBe(top);
      await expect(sectionNav(page).getByRole('link').first()).toBeInViewport();
      // The focus ring (3 px at 2 px offset) must not run under the rail's strip or the top bar, which sit above the row.
      expect(((await sectionNav(page).getByRole('link').first().boundingBox())?.y ?? 0) - 5, 'the ring of a link clears what is above the row').toBeGreaterThanOrEqual(top);
      expect(await row(page).evaluate((element) => getComputedStyle(element).boxShadow)).toBe('none');
      // Opaque, on the canvas: what scrolls under it does not show through.
      expect(await row(page).evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(await page.locator('main').evaluate((element) => getComputedStyle(element).backgroundColor));
    });
  }

  for (const [width, height] of [[1440, 500], [768, 500]] as const) {
    test(`does not cover a control the keyboard reaches going backwards at ${width.toString()} px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await adminWorkspace(page);
      await page.goto('/product/sla');
      await expect(page.locator('[data-part="sla-form"]')).toBeVisible();
      const covered = await page.evaluate(() => {
        const controls = [...document.querySelectorAll<HTMLElement>('.cfg input:not([disabled]), .cfg select:not([disabled]), .cfg button:not([disabled]), .cfg a[href]')].filter((element) => element.offsetParent !== null && element.tabIndex >= 0);
        const pinned = document.querySelector('[data-part="section-row"]')?.getBoundingClientRect();
        const at = (element: Element): number => element.getBoundingClientRect().top + window.scrollY;
        const after = controls.findIndex((control, index) => index > 0 && at(controls[index - 1] as HTMLElement) > 300 && at(control) - at(controls[index - 1] as HTMLElement) > 120);
        const before = controls[after - 1];
        const next = controls[after];
        if (!pinned || !before || !next) return undefined;
        next.focus();
        // The earlier control ends up under the pinned row, and the later one stays in sight.
        window.scrollTo(0, at(before) - pinned.top - 4);
        before.dataset.earlier = '';
        return before.getBoundingClientRect().top < pinned.bottom;
      });
      expect(covered, 'the earlier control starts under the row').toBe(true);
      await page.keyboard.press('Shift+Tab');
      const earlier = page.locator('[data-earlier]');
      await expect(earlier).toBeFocused();
      await expect.poll(async () => (await earlier.boundingBox())?.y ?? 0).toBeGreaterThanOrEqual(await row(page).evaluate((element) => element.getBoundingClientRect().bottom));
    });
  }

  // At 1440 the Tickets row, the longest section, takes one line; at 1024 and 768 it may take two (DESIGN.md, Sections and sub-navigation). At every width it stays inside the
  // viewport, and a row that grows past it wraps again, with no sideways scroll.
  for (const [width, oneLine] of [[1440, true], [1024, false], [768, false]] as const) {
    test(`the longest section ${oneLine ? 'fits on one line' : 'stays inside the viewport'} at ${width.toString()} px, and wraps with no sideways scroll when it does not fit`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await adminWorkspace(page);
      await page.goto('/product/statuses');
      await expect(title(page)).toBeVisible();
      const links = sectionNav(page).getByRole('link');
      await expect(links).toHaveCount(SECTIONS.product.find((section) => section.id === 'tickets')?.entries.length ?? 0);
      const inside = async (): Promise<void> => {
        expect(await sideways(page), 'no sideways scroll').toBeLessThanOrEqual(0);
        const clientWidth = await page.evaluate(() => document.documentElement.clientWidth);
        for (const box of await links.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().toJSON() as DOMRect))) {
          expect(box.left, 'a link starts inside the viewport').toBeGreaterThanOrEqual(0);
          expect(box.right, 'a link ends inside the viewport').toBeLessThanOrEqual(clientWidth);
        }
        // What it reserves at the top follows its height.
        await expect.poll(() => page.evaluate(() => {
          const height = document.querySelector('[data-part="section-row"]')?.getBoundingClientRect().height ?? 0;
          const reserved = [...getComputedStyle(document.documentElement).scrollPaddingTop.matchAll(/[\d.]+(?=px)/g)].reduce((sum, [px]) => sum + Number(px), 0);
          return reserved - height;
        }), 'the room reserved at the top covers the row').toBeGreaterThanOrEqual(0);
      };
      await inside();
      const before = (await row(page).boundingBox())?.height ?? 0;
      console.log(`MEASURE ${width} ${before}`);
      if (oneLine) {
        expect(before, 'one row').toBeLessThan(60);
        const tops = await links.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().top));
        expect(new Set(tops).size, 'every link on one line').toBe(1);
      }

      await sectionNav(page).locator('[data-part="section-name"]').evaluate((element) => { element.textContent = 'Una sección con un nombre tan largo que no cabe en la misma fila que sus páginas'; });
      await expect.poll(async () => (await row(page).boundingBox())?.height ?? 0, 'it wraps').toBeGreaterThan(before);
      await inside();
    });
  }

  for (const [width, height] of [[1440, 500], [768, 500]] as const) {
    test(`keeps the page where it is when the keyboard reaches a pinned link at ${width.toString()} px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await adminWorkspace(page);
      await page.goto('/product/sla');
      await expect(page.locator('[data-part="sla-form"]')).toBeVisible();
      await page.evaluate(() => {
        document.querySelector<HTMLElement>('.cfg a[href], .cfg button, .cfg input')?.focus({ preventScroll: true });
        window.scrollTo(0, 300);
      });
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(300);
      await page.keyboard.press('Shift+Tab');
      await expect(sectionNav(page).getByRole('link').last()).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      const links = sectionNav(page).getByRole('link');
      await expect(links.nth((await links.count()) - 2), 'the link before the last').toBeFocused();
      expect(await page.evaluate(() => window.scrollY), 'the row sits inside the room it reserves, which must not move the page').toBe(300);
    });
  }

  test('leaves no room reserved at the top once there is no pinned row', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await adminWorkspace(page);
    const reserved = (): Promise<string> => page.evaluate(() => document.documentElement.style.scrollPaddingTop);

    await page.goto('/product/statuses');
    await expect(title(page)).toBeVisible();
    await expect.poll(reserved, 'a pinned row reserves room').not.toBe('');

    await test.step('leaving the section for a page with no row, without a reload', async () => {
      await productSection(page).getByRole('link', { name: message('shell.product.teams'), exact: true }).click();
      await expect(page).toHaveURL(/\/product\/teams$/);
      await expect(row(page)).toHaveCount(0);
      await expect.poll(reserved).toBe('');
    });

    await test.step('coming back reserves it again', async () => {
      await productSection(page).getByRole('link', { name: message('shell.product.sections.tickets'), exact: true }).click();
      await expect(row(page)).toBeVisible();
      await expect.poll(reserved).not.toBe('');
    });

    await test.step('resizing to a phone width, where the row is not pinned', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(sectionSelect(page)).toBeVisible();
      await expect.poll(reserved).toBe('');
    });

    await test.step('and back to a width that pins it', async () => {
      await page.setViewportSize({ width: 1024, height: 768 });
      await expect(sectionNav(page)).toBeVisible();
      await expect.poll(reserved).not.toBe('');
    });
  });

  test('on a phone it is a full-width select 44 px high reading the section and the page, then the product, then the title', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const world = await adminWorkspace(page);
    await page.goto('/product/statuses');
    await expect(title(page)).toBeVisible();
    await expect(sectionNav(page)).toBeHidden();
    const select = sectionSelect(page);
    await expect(select).toBeVisible();
    const words = `${message('shell.product.sections.tickets')}: ${message('shell.product.statuses')}`;
    expect(await select.evaluate((element: HTMLSelectElement) => element.selectedOptions[0]?.text.trim())).toBe(words);
    expect((await page.locator('[data-part="section-select"] label').boundingBox())?.width, 'the label is for assistive technology only').toBeLessThanOrEqual(1);
    const box = await select.boundingBox();
    expect(box?.height).toBe(44);
    expect(box?.x).toBe(12);
    expect(box?.width).toBe(390 - 24);
    const product = (await world.asAgent.productsGet(world.productId)).name;
    await expect(scopeName(page)).toHaveText(product);
    const scopeBox = await scopeName(page).boundingBox();
    const titleBox = await title(page).boundingBox();
    expect(box!.y + box!.height).toBeLessThanOrEqual(scopeBox!.y);
    expect(scopeBox!.y + scopeBox!.height).toBeLessThanOrEqual(titleBox!.y);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`takes its ground from the canvas of the ${theme} theme`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      await adminWorkspace(page);
      await page.goto('/product/statuses');
      await expect(title(page)).toBeVisible();
      await expect.poll(() => row(page).evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(await page.locator('main').evaluate((element) => getComputedStyle(element).backgroundColor));
      const ink = await sectionNav(page).locator('a[aria-current="page"]').evaluate((element) => getComputedStyle(element).color);
      expect(ink).toBe(await title(page).evaluate((element) => getComputedStyle(element).color));
    });
  }
});
