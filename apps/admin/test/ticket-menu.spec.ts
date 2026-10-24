import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { urls } from './support/ports';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';
import { changeStatusFromMenu, ticketMenu, ticketMenuButton } from './support/ticket-menu';

const row = (page: Page, ticketId: string): Locator => page.locator(`tbody [data-ticket-id="${ticketId}"]`);
const card = (page: Page, ticketId: string): Locator => page.locator(`.kanban [data-ticket-id="${ticketId}"]`);
const menuItems = (ticket: Locator): Locator => ticketMenu(ticket).getByRole('menuitem');

/** The id of a status of the world's product by its name. */
async function statusId(world: Workspace, name: string): Promise<string> {
  const found = (await world.asAgent.statusesRead(world.productId)).statuses.find((status) => status.name === name)?.id;
  if (found === undefined) throw new Error(`No status named ${name}`);
  return found;
}

/** The status of a ticket as the API leaves it. */
async function statusBecomes(world: Workspace, ticketId: string, expected: string): Promise<void> {
  await expect
    .poll(async () => {
      const ticket = await world.asAgent.ticketsGet(ticketId);
      return ticket.viewer === 'AGENT' ? ticket.statusId : undefined;
    })
    .toBe(expected);
}

test.describe('the context menu of a ticket in the inbox', () => {
  test.beforeEach(async ({ context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: urls.admin });
  });

  test('opens on a right click on a row of the table instead of the browser menu, with what that menu gave a link @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const ticket = await world.openTicket({ body: 'No puedo iniciar sesión desde ayer', subject: 'Sin acceso' });
    await signIn(page, world.agent);
    await expect(row(page, ticket.id)).toBeVisible();

    await row(page, ticket.id).click({ button: 'right' });
    await expect(ticketMenu(row(page, ticket.id))).toBeVisible();
    await expect(menuItems(row(page, ticket.id))).toHaveText([
      message('inbox.menu.open'),
      message('inbox.menu.openInNewTab'),
      message('inbox.menu.copyUrl'),
      message('inbox.menu.copyNumber'),
      new RegExp(message('inbox.menu.changeStatus')),
      new RegExp(message('inbox.menu.assignTo')),
    ]);
    await expect(menuItems(row(page, ticket.id)).first()).toBeFocused();
    await expect(ticketMenu(row(page, ticket.id)).getByRole('menuitem', { name: message('inbox.menu.openInNewTab') })).toHaveAttribute('target', '_blank');

    await page.keyboard.press('Escape');
    await expect(ticketMenu(row(page, ticket.id))).toHaveCount(0);
    await expect(row(page, ticket.id).locator('[data-part="number"]')).toBeFocused();
  });

  test('opens from its «⋯» button and from Shift+F10 or the ContextMenu key on the focused row, and copies the address and the number', async ({ page }) => {
    const world = await seedWorkspace();
    const ticket = await world.openTicket({ body: 'La factura sale en blanco', subject: 'Factura vacía' });
    await signIn(page, world.agent);
    const link = row(page, ticket.id).locator('[data-part="number"]');
    await expect(link).toBeVisible();

    await test.step('the «⋯» button is named for the ticket and opens the same menu', async () => {
      await expect(ticketMenuButton(row(page, ticket.id))).toHaveAccessibleName(message('inbox.menu.label', { number: ticket.number }));
      await ticketMenuButton(row(page, ticket.id)).click();
      await expect(ticketMenu(row(page, ticket.id))).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(ticketMenuButton(row(page, ticket.id))).toBeFocused();
    });

    await test.step('Shift+F10 on the row moves the focus into the menu; the arrows reach «Copiar URL», which copies the whole address', async () => {
      await link.focus();
      await page.keyboard.press('Shift+F10');
      await expect(menuItems(row(page, ticket.id)).first()).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await expect(ticketMenu(row(page, ticket.id)).getByRole('menuitem', { name: message('inbox.menu.copyUrl') })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('status').filter({ hasText: message('inbox.menu.urlCopied', { number: ticket.number }) })).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${urls.admin}/inbox/${ticket.id}`);
      await expect(link).toBeFocused();
    });

    await test.step('the ContextMenu key opens it too; End reaches the last item and «Copiar número» copies the number', async () => {
      await page.keyboard.press('ContextMenu');
      await expect(menuItems(row(page, ticket.id)).first()).toBeFocused();
      await page.keyboard.press('End');
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('ArrowUp');
      await expect(ticketMenu(row(page, ticket.id)).getByRole('menuitem', { name: message('inbox.menu.copyNumber') })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('status').filter({ hasText: message('inbox.menu.numberCopied', { number: ticket.number }) })).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(ticket.number);
    });
  });

  test('changes the status of a row from «Cambiar estado», through the API, and says so aloud @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const ticket = await world.openTicket({ body: 'No me llega el correo de confirmación', subject: 'Sin correo' });
    const working = await statusId(world, 'En progreso');
    await signIn(page, world.agent);
    await expect(row(page, ticket.id)).toBeVisible();

    await test.step('the submenu opens with the keyboard too: ArrowRight enters it, ArrowLeft comes back', async () => {
      await ticketMenuButton(row(page, ticket.id)).click();
      await page.keyboard.press('End');
      await page.keyboard.press('ArrowUp');
      await expect(row(page, ticket.id).locator('[data-part="menu-change-status"]')).toBeFocused();
      await page.keyboard.press('ArrowRight');
      await expect(row(page, ticket.id).locator('[data-part="move-target"]').first()).toBeFocused();
      await page.keyboard.press('ArrowLeft');
      await expect(row(page, ticket.id).locator('[data-part="menu-change-status"]')).toBeFocused();
      await expect(row(page, ticket.id).locator('[data-part="status-menu"]')).toHaveCount(0);
      await page.keyboard.press('Escape');
    });

    await test.step('a destination moves the ticket through the API; the row shows its new status once the list is read again', async () => {
      const answer = page.waitForResponse((response) => response.url().endsWith(`/api/tickets/${ticket.id}/transitions`) && response.request().method() === 'POST');
      await changeStatusFromMenu(row(page, ticket.id), working);
      expect((await answer).ok()).toBe(true);
      await statusBecomes(world, ticket.id, working);
      await expect(page.locator('[data-part="move-announcer"]')).toHaveText(message('inbox.kanban.move.moved', { number: ticket.number, status: 'En progreso' }));
      await expect(row(page, ticket.id).locator('.row__seal')).toContainText('En progreso');
    });
  });

  test('opens on a right click on a card of the board, where «Cambiar estado» is what «Mover a…» was', async ({ page }) => {
    const world = await seedWorkspace();
    const ticket = await world.openTicket({ body: 'No puedo iniciar sesión desde ayer', subject: 'Sin acceso' });
    await signIn(page, world.agent);
    await page.locator('[data-layout="kanban"]').click();
    await expect(card(page, ticket.id)).toBeVisible();

    await card(page, ticket.id).click({ button: 'right' });
    await expect(ticketMenu(card(page, ticket.id))).toBeVisible();
    await card(page, ticket.id).locator('[data-part="menu-change-status"]').click();
    await expect(card(page, ticket.id).locator('[data-part="move-target"]')).toHaveText(['En progreso']);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(ticketMenu(card(page, ticket.id))).toHaveCount(0);
  });
});

test.describe('the context menu of a ticket on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('opens on a long press of a row, and lifting the finger does not open the ticket', async ({ page }) => {
    const world = await seedWorkspace();
    const ticket = await world.openTicket({ body: 'No puedo iniciar sesión desde ayer', subject: 'Sin acceso' });
    await signIn(page, world.agent);
    await expect(row(page, ticket.id)).toBeVisible();
    const box = await row(page, ticket.id).locator('[data-part="subject"]').boundingBox();
    if (box === null) throw new Error('The row is not on screen');
    const point = { x: Math.round(box.x + 10), y: Math.round(box.y + box.height / 2) };
    // A real touch, held: the browser's own touch events, not synthetic pointer events.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await expect(ticketMenu(row(page, ticket.id))).toBeVisible();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(ticketMenu(row(page, ticket.id))).toBeVisible();
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(menuItems(row(page, ticket.id))).toHaveCount(6);
  });
});
