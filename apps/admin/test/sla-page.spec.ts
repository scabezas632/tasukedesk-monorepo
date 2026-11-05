import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

const WIDTHS = [1440, 1024, 390, 320] as const;
const panel = (page: Page): Locator => page.getByRole('region', { name: message('config.sla.title') });

/**
 * The order of the «General» tab of the SLA: whether it is on is the first thing on the page, each section is its own surface, and how a change applies is read right before saving.
 */
test.describe('the opening and the save of the SLA page', () => {
  test('the switch and its state are in view without scrolling at 1440px, and the notice is the last thing before save', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/sla');

    const measurement = panel(page).locator('[data-part="sla-measurement"]');
    await expect(measurement.getByRole('heading', { name: message('config.sla.measurementTitle') })).toBeInViewport({ ratio: 1 });
    await expect(measurement.getByRole('checkbox', { name: message('config.sla.enabled') })).toBeInViewport({ ratio: 1 });
    const tag = measurement.locator('[data-part="state-tag"]');
    await expect(tag).toBeInViewport({ ratio: 1 });
    await expect(tag).toHaveText(message('common.stateTag.on'));

    const order = await panel(page).evaluate((root) => {
      const notice = root.querySelector('[data-part="sla-notice"]');
      const save = root.querySelector('[data-part="sla-save"]');
      const fields = [...root.querySelectorAll('[data-part="sla-form"] input, [data-part="sla-form"] select')];
      return {
        fields: fields.length,
        fieldsBeforeNotice: notice !== null && fields.every((field) => (field.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0),
        directlyBeforeSave: save?.previousElementSibling === notice,
      };
    });
    expect(order.fields).toBeGreaterThan(0);
    expect(order.fieldsBeforeNotice).toBe(true);
    expect(order.directlyBeforeSave).toBe(true);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`every section is a surface that fits, with no sideways scroll, in the ${colorScheme} theme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      const world = await seedWorkspace();
      await signIn(page, world.agent);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto('/product/sla');
        await expect(panel(page).locator('[data-part="sla-measurement"]')).toBeVisible();
        const seen = await page.evaluate(() => {
          const root = document.documentElement;
          const frame = document.querySelector('.cfg');
          const ground = (selector: string): string => {
            const element = document.querySelector(selector);
            return element === null ? '' : getComputedStyle(element).backgroundColor;
          };
          return {
            sideways: Math.max(root.scrollWidth - root.clientWidth, frame === null ? 0 : frame.scrollWidth - frame.clientWidth),
            surfaces: [...document.querySelectorAll('[data-part="sla-form"] .cfg-card')].map((card) => ({ inner: card.scrollWidth, outer: card.clientWidth, shadow: getComputedStyle(card).boxShadow })),
            card: ground('[data-part="sla-form"] .cfg-card'),
          };
        });
        expect(seen.sideways, `${width.toString()}px, sideways`).toBeLessThanOrEqual(0);
        expect(seen.surfaces.length, 'the switch, the targets and the calendar').toBe(3);
        for (const surface of seen.surfaces) {
          expect(surface.inner, `${width.toString()}px, inside a surface`).toBeLessThanOrEqual(surface.outer);
          expect(surface.shadow).not.toBe('none');
        }
        expect(seen.card, 'the surface has its ground').not.toBe('rgba(0, 0, 0, 0)');
      }
    });
  }
});
