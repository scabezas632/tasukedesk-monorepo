import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

const detail = (page: Page): Locator => page.getByRole('region', { name: message('tickets.detail.label') });
const handle = (page: Page): Locator => page.getByRole('separator', { name: message('common.resizePanel.label') });
const pane = (page: Page): Locator => page.locator('#ticket-pane');
const list = (page: Page): Locator => page.locator('.workspace .queue');
const widthOf = async (locator: Locator): Promise<number> => {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('the element has no box');
  return Math.round(box.width);
};
const pressEdge = async (page: Page): Promise<{ x: number; y: number }> => {
  const box = await handle(page).boundingBox();
  if (box === null) throw new Error('the handle has no box');
  const at = { x: box.x + box.width / 2, y: 450 };
  await page.mouse.move(at.x, at.y);
  return at;
};
/** Drags the edge of the panel by `dx` pixels: to the left (negative) it grows. */
async function drag(page: Page, dx: number): Promise<void> {
  const { x, y } = await pressEdge(page);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 4 });
  await page.mouse.move(x + dx, y + 30, { steps: 4 });
  await page.mouse.up();
}
const noSidewaysScroll = async (page: Page): Promise<void> => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

/** ADR-0146: the side panels are resized by their edge, within limits, and this browser remembers each width. */
test.describe('resizing a side panel (ADR-0146)', () => {
  test('the open ticket grows over the list with the pointer and the keyboard, within its limits, and keeps its width @critical', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const world = await seedWorkspace();
    const ticket = await world.openTicket({ body: 'Desde ayer no puedo exportar las obras a Excel: el botón no hace nada.', subject: 'No puedo exportar' });
    const other = await world.openTicket({ body: 'La factura llegó dos veces', subject: 'Factura doble' });
    await signIn(page, world.agent);
    await page.goto(`/inbox/${ticket.id}`);
    await expect(detail(page).locator('[data-part="number"]')).toHaveText(ticket.number);
    const first = await widthOf(pane(page));

    await test.step('dragged 150 px to the left, it is 150 px wider and the list gives up the room', async () => {
      const before = await widthOf(list(page));
      await drag(page, -150);
      expect(Math.abs((await widthOf(pane(page))) - (first + 150))).toBeLessThanOrEqual(1);
      expect(Math.abs((await widthOf(list(page))) - (before - 150))).toBeLessThanOrEqual(1);
      await noSidewaysScroll(page);
    });

    await test.step('a reload and another ticket keep it', async () => {
      await page.reload();
      await expect(detail(page).locator('[data-part="number"]')).toHaveText(ticket.number);
      expect(Math.abs((await widthOf(pane(page))) - (first + 150))).toBeLessThanOrEqual(1);
      await page.goto(`/inbox/${other.id}`);
      await expect(detail(page).locator('[data-part="number"]')).toHaveText(other.number);
      expect(Math.abs((await widthOf(pane(page))) - (first + 150))).toBeLessThanOrEqual(1);
    });

    await test.step('it stops where the list keeps 30rem, and at its own narrowest', async () => {
      await drag(page, -1000);
      expect(await widthOf(list(page))).toBe(480);
      expect(await list(page).locator('.layout-toggle').evaluate((toggle) => toggle.scrollWidth - toggle.clientWidth), '«Tabla / Kanban» is whole').toBeLessThanOrEqual(0);
      await noSidewaysScroll(page);
      await drag(page, 900);
      const narrowest = await widthOf(pane(page));
      expect(narrowest).toBeLessThan(first);
      expect(narrowest).toBeGreaterThan(350);
      await noSidewaysScroll(page);
    });

    await test.step('Escape gives a drag up, and the ticket stays open', async () => {
      const before = await widthOf(pane(page));
      const { x, y } = await pressEdge(page);
      await page.mouse.down();
      await page.mouse.move(x - 120, y, { steps: 4 });
      expect(await widthOf(pane(page))).toBeGreaterThan(before);
      await page.keyboard.press('Escape');
      await page.mouse.up();
      expect(await widthOf(pane(page))).toBe(before);
      await expect(detail(page)).toBeVisible();
    });

    await test.step('a double click goes back to the first width; the arrows move it by 1rem and Enter forgets it', async () => {
      const { x, y } = await pressEdge(page);
      await page.mouse.dblclick(x, y);
      expect(await widthOf(pane(page))).toBe(first);
      await handle(page).press('ArrowLeft');
      expect(await widthOf(pane(page))).toBe(first + 16);
      await handle(page).press('Enter');
      expect(await widthOf(pane(page))).toBe(first);
    });
  });

  test('a width chosen on a large screen is cut on a small one and comes back, and a narrow screen has no edge to drag', async ({ page }) => {
    await page.setViewportSize({ width: 1800, height: 900 });
    const world = await seedWorkspace();
    const ticket = await world.openTicket({ body: 'Hola, necesito ayuda.', subject: 'Sin acceso' });
    await signIn(page, world.agent);
    await page.goto(`/inbox/${ticket.id}`);
    await expect(detail(page).locator('[data-part="number"]')).toHaveText(ticket.number);
    await drag(page, -400);
    const chosen = await widthOf(pane(page));
    await page.setViewportSize({ width: 1300, height: 900 });
    expect(await widthOf(pane(page))).toBeLessThan(chosen);
    expect(await widthOf(list(page))).toBe(480);
    await noSidewaysScroll(page);
    await page.setViewportSize({ width: 1100, height: 900 });
    await expect(handle(page)).toHaveCount(0);
    await page.setViewportSize({ width: 1800, height: 900 });
    expect(await widthOf(pane(page))).toBe(chosen);
  });

  test('widened, the side column has an edge and a width of its own', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const world = await seedWorkspace();
    const ticket = await world.openTicket({ body: 'Hola, necesito ayuda.', subject: 'Sin acceso' });
    await signIn(page, world.agent);
    await page.goto(`/inbox/${ticket.id}?full=1`);
    await expect(detail(page).locator('[data-part="number"]')).toHaveText(ticket.number);
    const side = detail(page).locator('.detail__side');
    const first = await widthOf(side);
    await drag(page, -100);
    expect(Math.abs((await widthOf(side)) - (first + 100))).toBeLessThanOrEqual(1);
    await detail(page).locator('[data-part="expand"]').click();
    await expect(list(page)).toBeVisible();
    expect(Math.abs((await widthOf(pane(page))) - 448), 'the side panel keeps its first width').toBeLessThanOrEqual(1);
    await noSidewaysScroll(page);
  });
});
