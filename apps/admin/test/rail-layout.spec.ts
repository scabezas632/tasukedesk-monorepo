import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

/** The focus ring reaches this far outside a link: `--focus-ring` (3px) and `--focus-offset` (2px). A scroller that leaves less room clips it. */
const FOCUS_RING = 5;
const letters = (length: number): string => Array.from(randomBytes(length), (byte) => String.fromCharCode(65 + (byte % 26))).join('');

const nav = (page: Page): Locator => page.getByRole('navigation', { name: message('shell.nav.label') });
const railScroller = (page: Page): Locator => page.locator('#rail');
const foot = (page: Page): Locator => page.locator('.rail__foot');
const logout = (page: Page): Locator => page.getByRole('button', { name: message('auth.logout.action') });
const menuButton = (page: Page): Locator => page.getByRole('button', { name: message('shell.menu') });

interface Overflow { readonly scrollHeight: number; readonly clientHeight: number }
const overflowOf = (locator: Locator): Promise<Overflow> => locator.evaluate((element) => ({ scrollHeight: element.scrollHeight, clientHeight: element.clientHeight }));
const scrollNavTo = (page: Page, edge: 'top' | 'bottom'): Promise<void> => nav(page).evaluate((element, to) => element.scrollTo({ top: to === 'top' ? 0 : element.scrollHeight, behavior: 'instant' }), edge);

/** The longest rail there is: an agent who administers a product and the organization. */
async function signInWithTheLongestRail(page: Page): Promise<void> {
  const world = await seedWorkspace();
  await (await platformAdminClient()).agentsMarkPlatformAdmin(world.agent.id);
  await signIn(page, world.agent);
  await expect(page.locator('[data-part="platform-section"]')).toBeAttached(); // attached: on a phone the drawer is still closed
  await expect(page.locator('[data-part="product-section"]')).toBeAttached();
  await expect(page.locator('[data-part="triage-link"]')).toBeAttached(); // the queues arrive after the rest
  await expect(page.locator('[data-part="my-escalations-link"]')).toBeAttached();
}

/** Every link of the navigation can be brought into the window by scrolling whichever part scrolls. */
async function expectEveryLinkReachable(page: Page): Promise<void> {
  const links = await nav(page).getByRole('link').all();
  expect(links.length).toBeGreaterThan(10);
  for (const link of links) {
    await link.scrollIntoViewIfNeeded();
    await expect(link).toBeInViewport({ ratio: 0.9 }); // scrolled to a fraction of a pixel
  }
}

/** The foot comes after the navigation and never over it, wherever the rail is scrolled. */
async function expectFootAfterNavigation(page: Page): Promise<void> {
  const last = await nav(page).getByRole('link').last().boundingBox();
  const start = await foot(page).boundingBox();
  expect(last).not.toBeNull();
  expect(start).not.toBeNull();
  expect(last!.y + last!.height).toBeLessThanOrEqual(start!.y);
}

test.describe('the rail with room to pin its foot', () => {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`keeps «Cerrar sesión» in view at 1440x900 with the navigation scrolled either way, in the ${colorScheme} theme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width: 1440, height: 900 });
      await signInWithTheLongestRail(page);

      await expect(logout(page)).toBeInViewport({ ratio: 1 });

      const scroller = await overflowOf(nav(page));
      expect(scroller.scrollHeight, 'this agent has more links than room, or the test proves nothing').toBeGreaterThan(scroller.clientHeight);
      const whole = await overflowOf(railScroller(page));
      expect(whole.scrollHeight, 'only the navigation scrolls, not the rail around it').toBe(whole.clientHeight);

      for (const edge of ['bottom', 'top'] as const) {
        await scrollNavTo(page, edge);
        await expect(logout(page)).toBeInViewport({ ratio: 1 });
        await expect(foot(page).getByTestId('agent-name')).toBeInViewport({ ratio: 1 });
      }

      await scrollNavTo(page, 'bottom');
      await expect(nav(page).getByRole('link').last()).toBeInViewport({ ratio: 1 });
      await expectFootAfterNavigation(page);

      const painted = await page.evaluate(() => {
        const navigation = getComputedStyle(document.querySelector('.rail__nav')!);
        const footStyle = getComputedStyle(document.querySelector('.rail__foot')!);
        const root = getComputedStyle(document.documentElement);
        return {
          scrollbarWidth: navigation.scrollbarWidth,
          scrollbarColor: navigation.scrollbarColor,
          pageScrollbar: root.scrollbarColor,
          edgeWidth: footStyle.borderTopWidth,
          edgeColor: footStyle.borderTopColor,
          rail: getComputedStyle(document.querySelector('.rail')!).backgroundColor,
          canvas: getComputedStyle(document.querySelector('.shell__main')!).backgroundColor,
        };
      });
      expect(painted.scrollbarWidth, 'the rail keeps its thin scrollbar when the navigation is what scrolls').toBe('thin');
      expect(painted.scrollbarColor).not.toBe(painted.pageScrollbar);
      expect(painted.edgeWidth).toBe('1px');
      expect(painted.edgeColor).not.toBe(painted.rail);
      expect(painted.rail).not.toBe(painted.canvas);
    });
  }

  // On its own: the arrow starts a smooth scroll that goes on after it, and would move whatever a test checks next.
  test('scrolls the navigation with the arrow keys from a link in it', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInWithTheLongestRail(page);
    await nav(page).getByRole('link').first().focus();
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => nav(page).evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await expect(logout(page)).toBeInViewport({ ratio: 1 });
  });

  test('lets the keyboard reach the whole navigation, with its focus ring whole', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInWithTheLongestRail(page);
    const links = nav(page).getByRole('link');
    const count = await links.count();

    await links.first().focus();
    await page.keyboard.press('Shift+Tab'); // leaves and comes back by keyboard, so the first link shows its ring too
    for (let index = 0; index < count; index += 1) {
      await page.keyboard.press('Tab');
      await expect(links.nth(index)).toBeFocused();
      await expect(links.nth(index)).toBeInViewport({ ratio: 1 });
      const fit = await links.nth(index).evaluate((link, ring) => {
        const box = link.getBoundingClientRect();
        const parent = link.closest('nav')!;
        const room = parent.getBoundingClientRect();
        return {
          outline: getComputedStyle(link).outlineStyle,
          left: box.left - ring >= room.left,
          right: box.right + ring <= room.left + parent.clientLeft + parent.clientWidth,
        };
      }, FOCUS_RING);
      expect(fit, `the ring of link ${index} is drawn and not clipped by the scroller`).toEqual({ outline: 'solid', left: true, right: true });
    }

    // The two ends of the scroll leave the ring room too: a link in between scrolls in with `scroll-padding`.
    const margin = async (link: Locator): Promise<{ above: number; below: number }> => {
      const box = (await link.boundingBox())!;
      const scroller = (await nav(page).boundingBox())!;
      return { above: box.y - scroller.y, below: scroller.y + scroller.height - (box.y + box.height) };
    };
    expect((await margin(links.last())).below).toBeGreaterThanOrEqual(FOCUS_RING);
    await scrollNavTo(page, 'top');
    expect((await margin(links.first())).above).toBeGreaterThanOrEqual(FOCUS_RING);
    await links.last().focus();

    await page.keyboard.press('Tab');
    await expect(foot(page).locator('[data-part="profile-link"]')).toBeFocused(); // the agent's name opens the profile first (ADR-0102 §1.1)
    // The language and the theme are at /profile (ADR-0102 §1.1, amended 2026-11-13): the logout is next, and the version, the link to «Cambios recientes», closes the foot.
    await page.keyboard.press('Tab');
    await expect(foot(page).locator('[data-part="logout"]')).toBeFocused();
    await expect(foot(page).locator('[data-part="logout"]')).toBeInViewport({ ratio: 1 });
    // The version is read from the session-only `/api/version` (whatever the build was given; `dev` without TASUKE_VERSION). A fresh browser has seen no release,
    // so the newest one is new to it and the version carries «Nuevo».
    await expect(foot(page).locator('[data-part="version"]')).toHaveText(new RegExp(`^${message('shell.version', { version: '' })}\\S+ ${message('shell.versionNew')}$`));
  });

  test('opens the product selector over the navigation, unclipped, with the foot still in view', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const world = await seedWorkspace();
    const admin = await platformAdminClient();
    await admin.agentsMarkPlatformAdmin(world.agent.id);
    const second = letters(5);
    const { id: other } = await admin.productsCreate({ name: `Segundo ${second}`, prefix: second, timeZone: 'America/Santiago', ownerMembership: false });
    await admin.agentsGrantRole(world.agent.id, other, { role: 'AGENT' });
    await signIn(page, world.agent);

    await page.locator('[data-part="trigger"]').click();
    const search = page.getByRole('searchbox', { name: message('shell.switcher.search') });
    await expect(search).toBeFocused();
    const options = page.getByRole('listbox', { name: message('shell.switcher.products') }).getByRole('option');
    await expect(options.first()).toBeInViewport({ ratio: 1 });
    await expect(logout(page)).toBeInViewport({ ratio: 1 });

    const onTop = await options.first().evaluate((option) => {
      const box = option.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return hit !== null && option.contains(hit);
    });
    expect(onTop, 'the list paints over the navigation that scrolls under it').toBe(true);
    const whole = await overflowOf(railScroller(page));
    expect(whole.scrollHeight, 'an open list does not make the rail scroll around the navigation').toBe(whole.clientHeight);

    await search.fill(`Segundo ${second}`);
    await options.first().click();
    await expect(page.locator('[data-part="switcher-name"]')).toHaveText(`Segundo ${second}`);
  });
});

test.describe('the rail with little height', () => {
  // 200 % zoom leaves 1280x600 of a 2560x1200 screen (WCAG 1.4.10): with the foot pinned there would be little room left for the navigation.
  for (const [width, height] of [[1440, 600], [1280, 480]] as const) {
    test(`scrolls as one with the foot after the navigation at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await signInWithTheLongestRail(page);

      const scroller = await overflowOf(nav(page));
      expect(scroller.scrollHeight, 'the navigation has no scroller of its own').toBe(scroller.clientHeight);
      const whole = await overflowOf(railScroller(page));
      expect(whole.scrollHeight, 'the rail is what scrolls').toBeGreaterThan(whole.clientHeight);

      await expectEveryLinkReachable(page);
      await expectFootAfterNavigation(page);
      await logout(page).scrollIntoViewIfNeeded();
      await expect(logout(page)).toBeInViewport({ ratio: 0.9 });
    });
  }

  test('pins the foot again from just above that height, with room left for the navigation', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 610 });
    await signInWithTheLongestRail(page);
    await expect(logout(page)).toBeInViewport({ ratio: 1 });
    await expectEveryLinkReachable(page);
    const scroller = await overflowOf(nav(page));
    expect(scroller.clientHeight, 'at least three links show above the foot').toBeGreaterThanOrEqual(3 * 44);
  });
});

test.describe('the drawer of a phone', () => {
  test('pins the foot in a tall window, with every link reachable above it', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signInWithTheLongestRail(page);
    await menuButton(page).click();
    await expect(railScroller(page)).toBeVisible();
    await expect(logout(page)).toBeInViewport({ ratio: 1 });
    await expectEveryLinkReachable(page);
    await expect(logout(page)).toBeInViewport({ ratio: 1 });
    await expectFootAfterNavigation(page);
  });

  // 200 % zoom on a 1440x900 screen leaves 720x450, the drawer's width and little height; a phone on its side is about the same.
  for (const [width, height] of [[720, 450], [844, 390]] as const) {
    test(`scrolls as one at ${width}x${height}, so the foot never covers the links`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await signInWithTheLongestRail(page);
      await menuButton(page).click();
      await expect(railScroller(page)).toBeVisible();
      const scroller = await overflowOf(nav(page));
      expect(scroller.scrollHeight, 'the navigation has no scroller of its own').toBe(scroller.clientHeight);
      await expectEveryLinkReachable(page);
      await expectFootAfterNavigation(page);
      await logout(page).scrollIntoViewIfNeeded();
      await expect(logout(page)).toBeInViewport({ ratio: 0.9 });
    });
  }
});
