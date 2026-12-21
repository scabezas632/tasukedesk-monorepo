import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';
import { assigneePicker, statusPicker, ticketMenu } from './support/ticket-menu';

/**
 * Pictures of the pickers of the inbox list for design review, not assertions about behavior: `E2E_SCREENSHOTS=1 corepack pnpm turbo run test:e2e --filter=admin` writes them to
 * apps/admin/.impeccable/review/ (git-ignored): the assignee picker of a row and the status picker of a row (1440x900), the assignee picker of a card on the board, the assignee
 * picker of a row beside an open ticket, and «Asignar a» of the ticket menu on a phone after a long press (390x844).
 */
test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are taken on request (E2E_SCREENSHOTS=1)');
const directory = fileURLToPath(new URL('../.impeccable/review/', import.meta.url));

async function inbox(): Promise<{ world: Workspace; first: { id: string; number: string } }> {
  const world = await seedWorkspace();
  const first = await world.openTicket({ body: 'No puedo iniciar sesión desde ayer, me dice que mi cuenta no existe.', subject: 'Sin acceso', priority: 'HIGH', topicId: world.topics.access });
  await world.asAgent.ticketsAssign(first.id, { agentId: world.agent.id }); // the picker is of a ticket somebody has; one nobody has offers to take it
  const second = await world.openTicket({ body: 'La factura de octubre sale en blanco al descargarla.', subject: 'Factura vacía', topicId: world.topics.billing });
  await world.asAgent.ticketsAssign(second.id, { agentId: world.agent.id });
  await world.openTicket({ body: 'Quisiera cambiar el contacto de facturación de mi cuenta.', priority: 'LOW' });
  return { world, first };
}

async function shoot(page: Page, name: string): Promise<void> {
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: `${directory}${name}.png` });
}

test.describe('pictures of the inbox pickers on a desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('the assignee picker of a row of the table', async ({ page }) => {
    const { world, first } = await inbox();
    await signIn(page, world.agent);
    const row = page.locator(`tbody [data-ticket-id="${first.id}"]`);
    await assigneePicker(row).click();
    await expect(row.locator('[data-part="picker-assign-target"]').first()).toBeFocused();
    await shoot(page, 'inbox-picker-assignee-table');
  });

  test('the status picker of a row of the table', async ({ page }) => {
    const { world, first } = await inbox();
    await signIn(page, world.agent);
    const row = page.locator(`tbody [data-ticket-id="${first.id}"]`);
    await statusPicker(row).click();
    await expect(row.locator('[data-part="picker-status-target"]').first()).toBeVisible();
    await shoot(page, 'inbox-picker-status-table');
  });

  test('the assignee picker of a card of the board', async ({ page }) => {
    const { world, first } = await inbox();
    await signIn(page, world.agent);
    await page.locator('[data-layout="kanban"]').click();
    const card = page.locator(`.kanban [data-ticket-id="${first.id}"]`);
    await assigneePicker(card).click();
    await expect(card.locator('[data-part="picker-assign-target"]').first()).toBeFocused();
    await shoot(page, 'inbox-picker-assignee-kanban');
  });

  test('the assignee picker of a row beside an open ticket', async ({ page }) => {
    const { world, first } = await inbox();
    await signIn(page, world.agent);
    await page.goto(`/inbox/${first.id}`);
    const row = page.locator(`tbody [data-ticket-id="${first.id}"]`);
    await expect(row).toBeVisible();
    await assigneePicker(row).click();
    await expect(row.locator('[data-part="picker-assign-target"]').first()).toBeFocused();
    await shoot(page, 'inbox-picker-assignee-narrow');
  });
});

test.describe('pictures of the inbox pickers on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('«Asignar a» of the menu after a long press on a row', async ({ page }) => {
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
    await row.locator('[data-part="menu-assign"]').tap();
    await expect(row.locator('[data-part="assign-target"]').first()).toBeVisible();
    await shoot(page, 'inbox-menu-assign-mobile');
  });

  test('the table of the inbox on a phone, with its pickers closed', async ({ page }) => {
    const { world } = await inbox();
    await signIn(page, world.agent);
    await expect(page.locator('[data-part="assignee-picker"]').first()).toBeVisible();
    await shoot(page, 'inbox-pickers-mobile');
  });
});
