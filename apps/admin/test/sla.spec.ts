import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';
import { specialistOf } from './support/specialist';

const panel = (page: Page): Locator => page.getByRole('region', { name: message('config.sla.title') });
const byName = (page: Page, key: string, values: Record<string, string | number> = {}): Locator => panel(page).getByLabel(message(key, values), { exact: true });
const weekday = (day: string): string => message(`config.sla.weekday.${day}`);
const firstResponse = (priority: string): string => message('config.sla.targets.targetOf', { target: message('config.sla.targets.firstResponse'), priority: message(`tickets.priority.${priority}`) });

/** A new product is born with its SLA on (ADR-0058 §8); the tests that turn it on start from a product whose administrator turned it off. */
async function turnedOff(world: Workspace): Promise<void> {
  const sla = await world.asAgent.productsSla(world.productId);
  await world.asAgent.productsConfigureSla(world.productId, { ...sla, enabled: false });
}

/**
 * The SLA of a product (ADR-0058, ADR-0059), on the real API: its administrator turns it on, reads how changes apply, edits the calendar and the targets in hours and
 * minutes, saves and finds them after a reload. A value the API refuses is said next to its section; a member who does not administer the product has no entry.
 */
test.describe('the SLA of a product', () => {
  test('the administrator turns it on, edits the hours, a holiday and a target, and finds them after a reload @critical', async ({ page }) => {
    const world = await seedWorkspace();
    await turnedOff(world);
    await signIn(page, world.agent);

    await test.step('the entry is in the Product section of the rail, and the screen says how changes apply', async () => {
      await page.locator('[data-part="product-section"]').getByRole('link', { name: message('shell.product.sla'), exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: message('config.sla.title') })).toBeVisible();
      const notice = panel(page).locator('[data-part="sla-notice"]');
      await expect(notice).toContainText(message('config.sla.notice.notRetroactive'));
      await expect(notice).toContainText(message('config.sla.notice.targets'));
      await expect(notice).toContainText(message('config.sla.notice.calendar'));
      await expect(panel(page).getByRole('combobox', { name: message('config.sla.calendar.timeZone') })).toHaveValue('America/Santiago');
    });

    await test.step('turned on, it says it counts from now', async () => {
      const enabled = panel(page).getByRole('checkbox', { name: message('config.sla.enabled') });
      await expect(enabled).not.toBeChecked();
      await enabled.check();
      await expect(panel(page).locator('[data-part="sla-notice-enabling"]')).toHaveText(message('config.sla.notice.enabling'));
    });

    await test.step('Saturday opens until midnight, a holiday is added and the urgent first response is two and a half hours', async () => {
      await panel(page).getByRole('button', { name: message('config.sla.calendar.addIntervalTo', { day: weekday('SATURDAY') }) }).click();
      await byName(page, 'config.sla.calendar.intervalStart', { day: weekday('SATURDAY'), n: 1 }).fill('10:00');
      await byName(page, 'config.sla.calendar.intervalEnd', { day: weekday('SATURDAY'), n: 1 }).fill('24:00');
      await panel(page).getByLabel(message('config.sla.calendar.holidayDate'), { exact: true }).fill('2026-12-25');
      await panel(page).getByRole('button', { name: message('config.sla.calendar.addHoliday') }).click();
      await panel(page).getByRole('spinbutton', { name: message('config.sla.targets.hoursOf', { target: firstResponse('URGENT') }) }).fill('2');
      await panel(page).getByRole('spinbutton', { name: message('config.sla.targets.minutesOf', { target: firstResponse('URGENT') }) }).fill('30');
      await panel(page).getByRole('button', { name: message('config.sla.save') }).click();
      await expect(page.getByRole('status').filter({ hasText: message('config.toast.slaConfigured') })).toBeVisible();
    });

    await test.step('after a reload it is on, with the same hours, holiday and target', async () => {
      await page.reload();
      await expect(panel(page).getByRole('checkbox', { name: message('config.sla.enabled') })).toBeChecked();
      await expect(byName(page, 'config.sla.calendar.intervalEnd', { day: weekday('SATURDAY'), n: 1 })).toHaveValue('24:00');
      await expect(panel(page).locator('[data-part="sla-holidays"] li')).toHaveText([/2026-12-25/]);
      await expect(panel(page).getByRole('spinbutton', { name: message('config.sla.targets.hoursOf', { target: firstResponse('URGENT') }) })).toHaveValue('2');
      await expect(panel(page).getByRole('spinbutton', { name: message('config.sla.targets.minutesOf', { target: firstResponse('URGENT') }) })).toHaveValue('30');
    });
  });

  test('hours that overlap are refused by the API and said on the weekly schedule', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/sla');
    await panel(page).getByRole('button', { name: message('config.sla.calendar.addIntervalTo', { day: weekday('MONDAY') }) }).click();
    await byName(page, 'config.sla.calendar.intervalStart', { day: weekday('MONDAY'), n: 2 }).fill('10:00');
    await byName(page, 'config.sla.calendar.intervalEnd', { day: weekday('MONDAY'), n: 2 }).fill('11:00');
    await panel(page).getByRole('button', { name: message('config.sla.save') }).click();
    await expect(panel(page).locator('[data-part="sla-error"]')).toHaveText(message('errors.INVALID_SLA_SETTINGS'));
    const schedule = panel(page).locator('[data-part="sla-schedule"]');
    await expect(schedule).toHaveAttribute('aria-invalid', 'true');
    await expect(schedule).toContainText(message('config.sla.problem.OVERLAPPING_INTERVALS'));
  });

  test('a member who does not administer the product reads the SLA from the rail, with nothing to change', async ({ page }) => {
    const world = await seedWorkspace();
    const tomas = await specialistOf(world);
    await signIn(page, tomas);
    const section = page.locator('[data-part="product-section"]');
    await expect(section.getByRole('link')).toHaveText([message('shell.product.sla')]);
    await section.getByRole('link', { name: message('shell.product.sla'), exact: true }).click();
    const summary = page.locator('[data-part="sla-summary"]');
    await expect(summary.locator('[data-part="sla-read-only"]')).toHaveText(message('config.sla.summary.readOnly'));
    await expect(summary.locator('[data-part="sla-summary-enabled"]')).toContainText(message('config.sla.summary.on'));
    await expect(summary).toContainText('America/Santiago');
    await expect(summary.locator('[data-part="sla-summary-day-MONDAY"]')).toContainText('09:00–18:00');
    await expect(summary.locator('[data-part="sla-summary-customer"] [data-priority="URGENT"]')).toContainText(message('config.sla.summary.hours', { hours: 1 }));
    await expect(summary.locator('input, select, textarea, button')).toHaveCount(0);
    await expect(page.getByRole('button', { name: message('config.sla.save') })).toHaveCount(0);
  });

  test('turning it off asks first: a cancel saves nothing, a confirm turns it off', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/sla');
    const enabled = panel(page).getByRole('checkbox', { name: message('config.sla.enabled') });
    await expect(enabled).toBeChecked();
    await enabled.uncheck();
    await panel(page).getByRole('button', { name: message('config.sla.save') }).click();
    const dialog = page.getByRole('dialog', { name: message('config.sla.disable.title') });
    await expect(dialog).toContainText(message('config.sla.disable.stops'));
    await expect(dialog).toContainText(message('config.sla.disable.notRetroactive'));

    await test.step('a cancel saves nothing', async () => {
      await dialog.getByRole('button', { name: message('common.cancel') }).click();
      await expect(dialog).toBeHidden();
      expect((await world.asAgent.productsSla(world.productId)).enabled).toBe(true);
    });

    await test.step('a confirm turns it off', async () => {
      await panel(page).getByRole('button', { name: message('config.sla.save') }).click();
      await dialog.getByRole('button', { name: message('config.sla.disable.confirm') }).click();
      await expect(page.getByRole('status').filter({ hasText: message('config.toast.slaConfigured') })).toBeVisible();
      await expect.poll(async () => (await world.asAgent.productsSla(world.productId)).enabled).toBe(false);
      await page.reload();
      await expect(panel(page).getByRole('checkbox', { name: message('config.sla.enabled') })).not.toBeChecked();
    });
  });

  test('reflows at 320 px without scrolling sideways', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('/product/sla');
    await expect(panel(page).getByRole('button', { name: message('config.sla.save') })).toBeVisible();
    await panel(page).getByRole('button', { name: message('config.sla.levels.add') }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  });
});
