import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';

/**
 * Pictures of the bulk actions of the inbox (ADR-0084) for design review, not assertions about behavior: `E2E_SCREENSHOTS=1` writes them to apps/admin/.impeccable/review/
 * (git-ignored), or to `E2E_SCREENSHOTS_DIR`: the table with the selection bar, the confirmation dialog and the result summary (1440x900), the board with a selection, and the
 * table with the selection bar on a phone (390x844).
 */
test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are taken on request (E2E_SCREENSHOTS=1)');
const directory = process.env.E2E_SCREENSHOTS_DIR === undefined ? fileURLToPath(new URL('../.impeccable/review/', import.meta.url)) : `${process.env.E2E_SCREENSHOTS_DIR.replace(/\/$/, '')}/`;

async function inbox(): Promise<{ world: Workspace; tickets: Array<{ id: string; number: string }>; closed: { id: string; number: string } }> {
  const world = await seedWorkspace();
  const tickets = [
    await world.openTicket({ body: 'No puedo iniciar sesión desde ayer, me dice que mi cuenta no existe.', subject: 'Sin acceso', priority: 'HIGH', topicId: world.topics.access }),
    await world.openTicket({ body: 'La factura de octubre sale en blanco al descargarla.', subject: 'Factura vacía', topicId: world.topics.billing }),
    await world.openTicket({ body: 'No me llega el correo de confirmación.', subject: 'Sin correo' }),
    await world.openTicket({ body: 'Quisiera cambiar el contacto de facturación de mi cuenta.', priority: 'LOW' }),
  ];
  const closed = await world.openTicket({ body: 'Ya está resuelto, gracias.', subject: 'Resuelto' });
  const { statuses } = await world.asAgent.statusesRead(world.productId);
  for (const category of ['OPEN', 'SOLVED', 'CLOSED']) await world.asAgent.ticketsTransition(closed.id, { statusId: statuses.find((status) => status.category === category && !status.archived)!.id });
  return { world, tickets, closed };
}

async function shoot(page: Page, name: string): Promise<void> {
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: `${directory}${name}.png` });
}

async function select(page: Page, ids: readonly string[], scope: string): Promise<void> {
  for (const id of ids) await page.locator(`${scope} [data-ticket-id="${id}"] [data-part="select"]`).click();
  await expect(page.locator('[data-part="selection-count"]')).toHaveText(message('inbox.selection.count', { n: ids.length }, ids.length));
}

async function openPriority(page: Page): Promise<void> {
  await page.locator('[data-part="bulk-action-SET_PRIORITY"]').click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('select').selectOption({ label: message('tickets.priority.URGENT') });
  await dialog.getByLabel(message('inbox.bulk.confirmLabel', { word: message('inbox.bulk.confirmWord') })).fill(message('inbox.bulk.confirmWord'));
}

test.describe('pictures of the bulk actions on a desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('the table with the selection bar', async ({ page }) => {
    const { world, tickets } = await inbox();
    await signIn(page, world.agent);
    await select(page, tickets.slice(0, 3).map((ticket) => ticket.id), 'tbody');
    await shoot(page, 'bulk-table-selection');
  });

  test('the confirmation dialog', async ({ page }) => {
    const { world, tickets } = await inbox();
    await signIn(page, world.agent);
    await select(page, tickets.map((ticket) => ticket.id), 'tbody');
    await openPriority(page);
    await shoot(page, 'bulk-confirmation');
  });

  test('the result summary with a refused ticket', async ({ page }) => {
    const { world, tickets, closed } = await inbox();
    await signIn(page, world.agent);
    await page.goto(`/inbox?${['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'].map((category) => `status=${category}`).join('&')}`); // the closed one too: the inbox opens on the active ones
    await select(page, [...tickets, closed].map((ticket) => ticket.id), 'tbody');
    await openPriority(page);
    await page.getByRole('dialog').getByRole('button', { name: message('inbox.bulk.apply') }).click();
    await expect(page.locator('[data-part="bulk-refusal"]')).toHaveCount(1);
    await shoot(page, 'bulk-result');
  });

  test('the board with a selection', async ({ page }) => {
    const { world, tickets } = await inbox();
    await signIn(page, world.agent);
    await page.locator('[data-layout="kanban"]').click();
    await select(page, tickets.slice(0, 2).map((ticket) => ticket.id), '.kanban');
    await shoot(page, 'bulk-kanban-selection');
  });
});

test.describe('pictures of the bulk actions on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the table with the selection bar', async ({ page }) => {
    const { world, tickets } = await inbox();
    await signIn(page, world.agent);
    await select(page, tickets.slice(0, 2).map((ticket) => ticket.id), 'tbody');
    await shoot(page, 'bulk-phone-selection');
  });
});
