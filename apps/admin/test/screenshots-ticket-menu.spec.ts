import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';
import { ticketMenu, ticketMenuButton } from './support/ticket-menu';

/**
 * Pictures of the context menu of a ticket for design review, not assertions about behavior: `E2E_SCREENSHOTS=1 corepack pnpm turbo run test:e2e --filter=admin` writes them to
 * apps/admin/.impeccable/review/ (git-ignored): the menu with «Cambiar estado» open on a row of the table and on a card of the board (1440x900), and on a phone after a long press (390x844).
 */
test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are taken on request (E2E_SCREENSHOTS=1)');
const directory = fileURLToPath(new URL('../.impeccable/review/', import.meta.url));

async function inbox(): Promise<{ world: Workspace; first: { id: string; number: string } }> {
  const world = await seedWorkspace();
  const first = await world.openTicket({ body: 'No puedo iniciar sesión desde ayer, me dice que mi cuenta no existe.', subject: 'Sin acceso', priority: 'HIGH', topicId: world.topics.access });
  await world.openTicket({ body: 'La factura de octubre sale en blanco al descargarla.', subject: 'Factura vacía', topicId: world.topics.billing });
  await world.openTicket({ body: 'Quisiera cambiar el contacto de facturación de mi cuenta.', priority: 'LOW' });
  return { world, first };
}

/** Opens «Cambiar estado» of the open menu and waits for its destinations. */
async function openStatuses(ticket: Locator): Promise<void> {
  await ticket.locator('[data-part="menu-change-status"]').click();
  await expect(ticket.locator('[data-part="move-target"]').first()).toBeVisible();
}

async function shoot(page: Page, name: string): Promise<void> {
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: `${directory}${name}.png` });
}

test.describe('pictures of the ticket menu on a desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('the menu of a row of the table, with its statuses', async ({ page }) => {
    const { world, first } = await inbox();
    await signIn(page, world.agent);
    const row = page.locator(`tbody [data-ticket-id="${first.id}"]`);
    await expect(row).toBeVisible();
    await row.click({ button: 'right', position: { x: 420, y: 20 } });
    await expect(ticketMenu(row)).toBeVisible();
    await openStatuses(row);
    await shoot(page, 'ticket-menu-table');
  });

  test('the menu of a card of the board, with its statuses', async ({ page }) => {
    const { world, first } = await inbox();
    await signIn(page, world.agent);
    await page.locator('[data-layout="kanban"]').click();
    const card = page.locator(`.kanban [data-ticket-id="${first.id}"]`);
    await expect(card).toBeVisible();
    await ticketMenuButton(card).click();
    await expect(ticketMenu(card)).toBeVisible();
    await openStatuses(card);
    await shoot(page, 'ticket-menu-kanban');
  });
});

test.describe('pictures of the ticket menu on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the menu after a long press on a row, with its statuses', async ({ page }) => {
    const { world, first } = await inbox();
    await signIn(page, world.agent);
    const row = page.locator(`tbody [data-ticket-id="${first.id}"]`);
    await expect(row).toBeVisible();
    const box = await row.boundingBox();
    if (box === null) throw new Error('The row is not on screen');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(box.x + 60), y: Math.round(box.y + box.height / 2) }] });
    await expect(ticketMenu(row)).toBeVisible();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await row.locator('[data-part="menu-change-status"]').tap();
    await expect(row.locator('[data-part="move-target"]').first()).toBeVisible();
    await shoot(page, 'ticket-menu-mobile');
  });
});
