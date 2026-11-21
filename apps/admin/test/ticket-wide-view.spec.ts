import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

const detail = (page: Page): Locator => page.getByRole('region', { name: message('tickets.detail.label') });
const row = (page: Page, number: string): Locator => page.getByRole('row').filter({ hasText: number });
const expand = (page: Page): Locator => detail(page).locator('[data-part="expand"]');
const full = (page: Page): string | null => new URL(page.url()).searchParams.get('full');

async function box(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  await expect(locator).toBeVisible();
  const measured = await locator.boundingBox();
  if (measured === null) throw new Error('the element is visible but has no box');
  return measured;
}

/**
 * ADR-0068: «Ampliar» on a wide screen. The ticket takes the whole workspace in two columns, the address carries `full=1` and wins over the agent's last choice in this browser,
 * the previous and next ticket keep the view, and «Reducir» brings the side panel back. Below 80rem nothing changes.
 */
test.describe('the wide view of a ticket (ADR-0068)', () => {
  test('widens the ticket in two columns, keeps it in the address, across a reload and to the next ticket, and remembers it @critical', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const world = await seedWorkspace();
    // Triage order: the same priority, so whoever waited longest goes first: the first ticket opened is the first row, the second one is its next.
    const first = await world.openTicket({ body: 'No puedo entrar al panel', subject: 'Sin acceso' });
    const second = await world.openTicket({ body: 'La factura llegó dos veces', subject: 'Factura doble' });
    await signIn(page, world.agent);
    await page.goto(`/inbox/${first.id}`);
    await expect(detail(page).locator('[data-part="number"]')).toHaveText(first.number);

    await test.step('beside the list the bar offers «Ampliar»', async () => {
      await expect(row(page, first.number)).toBeVisible();
      await expect(expand(page)).toHaveText(message('tickets.detail.expand'));
      expect(full(page)).toBeNull();
    });

    await test.step('«Ampliar» hides the list, writes full=1 and lays the ticket in two columns', async () => {
      await expand(page).click();
      await expect(page).toHaveURL(/[?&]full=1/);
      await expect(expand(page)).toHaveText(message('tickets.detail.reduce'));
      await expect(row(page, first.number)).toBeHidden();
      const activity = await box(detail(page).locator('#ticket-activity'));
      const header = await box(detail(page).locator('header.head'));
      expect(activity.x + activity.width, 'the activity on the left, the header on the right').toBeLessThanOrEqual(header.x + 1);
      expect(Math.abs(activity.y - header.y), 'side by side, near the top').toBeLessThan(120);
      expect(activity.width, 'the activity takes the room').toBeGreaterThan(header.width);
    });

    await test.step('a reload keeps it', async () => {
      await page.reload();
      await expect(expand(page)).toHaveText(message('tickets.detail.reduce'));
      await expect(row(page, first.number)).toBeHidden();
    });

    await test.step('the next ticket opens widened, full=1 kept', async () => {
      await detail(page).locator('[data-part="next"]').click();
      await expect(detail(page).locator('[data-part="number"]')).toHaveText(second.number);
      await expect(page).toHaveURL(new RegExp(`/inbox/${second.id}\\?(.*&)?full=1`));
      await expect(expand(page)).toHaveText(message('tickets.detail.reduce'));
    });

    await test.step('the agent\'s choice opens a ticket widened when the address says nothing', async () => {
      await page.goto(`/inbox/${first.id}`);
      await expect(detail(page).locator('[data-part="number"]')).toHaveText(first.number);
      await expect(expand(page)).toHaveText(message('tickets.detail.reduce'));
      await expect(row(page, first.number)).toBeHidden();
    });

    await test.step('«Reducir» brings the side panel and the list back, and full leaves the address', async () => {
      await expand(page).click();
      await expect(expand(page)).toHaveText(message('tickets.detail.expand'));
      await expect(row(page, first.number)).toBeVisible();
      expect(full(page)).toBeNull();
    });

    await test.step('the address wins over the choice: full=1 opens widened', async () => {
      await page.goto(`/inbox/${first.id}?full=1`);
      await expect(expand(page)).toHaveText(message('tickets.detail.reduce'));
      await expect(row(page, first.number)).toBeHidden();
    });
  });

  test('changes nothing on a phone: no «Ampliar», and full=1 has no effect', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const world = await seedWorkspace();
    const ticket = await world.openTicket({ body: 'Hola, necesito ayuda.', subject: 'Sin acceso' });
    await signIn(page, world.agent);
    await page.goto(`/inbox/${ticket.id}?full=1`);
    await expect(detail(page).locator('[data-part="number"]')).toHaveText(ticket.number);
    await expect(detail(page).locator('[data-part="back"]')).toBeVisible();
    await expect(expand(page)).toHaveCount(0);
    await expect(detail(page)).not.toHaveClass(/\bdetail--wide\b/);
  });

  // The work area tucks under the rail with a rounded top-leading corner; a ticket that is the work area itself keeps that corner, as the inbox does.
  for (const { name, width, query } of [
    { name: 'in place of the list', width: 1100, query: '' },
    { name: 'widened', width: 1440, query: '?full=1' },
  ]) {
    test(`keeps the rounded corner of the work area ${name}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const world = await seedWorkspace();
      const ticket = await world.openTicket({ body: 'No puedo entrar al panel', subject: 'Sin acceso' });
      await signIn(page, world.agent);
      await page.goto(`/inbox/${ticket.id}${query}`);
      await expect(detail(page).locator('[data-part="number"]')).toHaveText(ticket.number);

      const corner = (locator: Locator): Promise<string> => locator.evaluate((element) => getComputedStyle(element).borderStartStartRadius);
      const workCorner = await corner(page.locator('.shell__main'));
      expect(workCorner).toBe('20px');
      expect(await corner(detail(page))).toBe(workCorner);
      expect(await corner(detail(page).locator('[data-part="bar"]'))).toBe(workCorner);
    });
  }
});
