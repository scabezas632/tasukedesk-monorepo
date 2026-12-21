import { expect, test } from '@playwright/test';
import type { Locator, Page, Response } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';

/**
 * ADR-0084: the agent marks tickets of one product in the inbox (a box per row and per card, `x`, Shift+click) and applies ONE action to all of them from the selection bar, after
 * typing «confirmar». The API changes each ticket with its single change; the bar sums up what changed, stayed and was refused, the list is read again and only the refused tickets
 * stay selected.
 */
const row = (page: Page, ticketId: string): Locator => page.locator(`tbody [data-ticket-id="${ticketId}"]`);
const card = (page: Page, ticketId: string): Locator => page.locator(`.kanban [data-ticket-id="${ticketId}"]`);
const box = (scope: Locator): Locator => scope.locator('[data-part="select"]');
const bar = (page: Page): Locator => page.locator('[data-part="selection-bar"]');
const count = (page: Page): Locator => page.locator('[data-part="selection-count"]');

const bulkAnswer = (page: Page): Promise<Response> => page.waitForResponse((response) => response.url().endsWith('/api/ticket-bulk-actions') && response.request().method() === 'POST');

/** The ticket as its agent reads it through the API. */
async function agentView(world: Workspace, ticketId: string) {
  const ticket = await world.asAgent.ticketsGet(ticketId);
  if (ticket.viewer !== 'AGENT') throw new Error('not an agent view');
  return ticket;
}

/** The status ids of the product by category: the first, not archived, of each. */
async function statusOf(world: Workspace): Promise<(category: string) => string> {
  const { statuses } = await world.asAgent.statusesRead(world.productId);
  return (category) => statuses.find((status) => status.category === category && !status.archived)!.id;
}

/** Presses an action of the bar, chooses its value, types the word and applies; answers the API's reply. */
async function apply(page: Page, type: string, value?: string): Promise<Response> {
  await bar(page).locator(`[data-part="bulk-action-${type}"]`).click();
  const dialog = page.getByRole('dialog');
  if (value !== undefined) await dialog.locator('select').selectOption({ label: value });
  await dialog.getByLabel(message('inbox.bulk.confirmLabel', { word: message('inbox.bulk.confirmWord') })).fill('Confirmar');
  const answer = bulkAnswer(page);
  await dialog.getByRole('button', { name: message('inbox.bulk.apply') }).click();
  return answer;
}

test.describe('bulk actions from the inbox (ADR-0084)', () => {
  test('marks rows by click, x and Shift+click, changes their priority after the typed word, and keeps the refused closed ticket selected @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const tickets = [
      await world.openTicket({ body: 'No puedo iniciar sesión desde ayer', subject: 'Sin acceso' }),
      await world.openTicket({ body: 'No me llega el correo de confirmación', subject: 'Sin correo' }),
      await world.openTicket({ body: 'La factura sale en blanco', subject: 'Factura vacía' }),
    ];
    const closed = await world.openTicket({ body: 'Ya está resuelto, gracias', subject: 'Resuelto' });
    const first = await statusOf(world);
    for (const category of ['OPEN', 'SOLVED', 'CLOSED']) await world.asAgent.ticketsTransition(closed.id, { statusId: first(category) });
    await signIn(page, world.agent);
    const everyStatus = `/inbox?${['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'].map((category) => `status=${category}`).join('&')}`; // the inbox opens on the active ones
    await page.goto(everyStatus);
    await expect(page.locator('tbody [data-ticket-id]')).toHaveCount(4);
    const order = await page.locator('tbody [data-ticket-id]').evaluateAll((rows) => rows.map((element) => element.getAttribute('data-ticket-id') ?? ''));
    expect(order).toHaveLength(4);

    await test.step('a click marks a ticket without opening it, and the bar appears', async () => {
      await expect(bar(page)).toHaveCount(0);
      await expect(box(row(page, order[0]!))).toHaveAccessibleName(message('inbox.selection.check', { number: (await row(page, order[0]!).locator('[data-part="number"]').textContent()) ?? '' }));
      await box(row(page, order[0]!)).click();
      expect(new URL(page.url()).pathname).toBe('/inbox');
      await expect(count(page)).toHaveText(message('inbox.selection.count', { n: 1 }, 1));
    });

    await test.step('x marks the ticket whose number has the focus, Shift+click the range up to another', async () => {
      await row(page, order[1]!).locator('[data-part="number"]').focus();
      await page.keyboard.press('x');
      await expect(box(row(page, order[1]!))).toBeChecked();
      await box(row(page, order[3]!)).click({ modifiers: ['Shift'] });
      for (const id of order) await expect(box(row(page, id))).toBeChecked();
      await expect(count(page)).toHaveText(message('inbox.selection.count', { n: 4 }, 4));
    });

    await test.step('«Prioridad» asks for the value and the word, then the API answers each ticket', async () => {
      await bar(page).locator('[data-part="bulk-action-SET_PRIORITY"]').click();
      const dialog = page.getByRole('dialog');
      await dialog.locator('select').selectOption({ label: message('tickets.priority.HIGH') });
      await expect(dialog.locator('[data-part="bulk-summary"]')).toHaveText(
        message('inbox.bulk.summary', { n: 4, action: message('inbox.bulk.action.SET_PRIORITY'), value: message('tickets.priority.HIGH') }, 4),
      );
      const applyButton = dialog.getByRole('button', { name: message('inbox.bulk.apply') });
      await expect(applyButton).toBeDisabled();
      await dialog.getByLabel(message('inbox.bulk.confirmLabel', { word: message('inbox.bulk.confirmWord') })).fill(' CONFIRMAR ');
      const answer = bulkAnswer(page);
      await applyButton.click();
      expect((await answer).ok()).toBe(true);
    });

    await test.step('the summary counts the changes and names the refused closed ticket; only it stays selected', async () => {
      await expect(page.locator('[data-part="bulk-changed"]')).toHaveText(message('inbox.bulk.result.changed', { n: 3 }));
      await expect(page.locator('[data-part="bulk-refused"]')).toHaveText(message('inbox.bulk.result.refused', { n: 1 }));
      await expect(page.locator('[data-part="bulk-refusal"]')).toHaveCount(1);
      await expect(page.locator('[data-part="bulk-refusal"]')).toContainText(`${closed.number}: `);
      await expect(page.locator('[data-part="move-announcer"]')).toHaveText(message('inbox.bulk.announce', { changed: 3, unchanged: 0, refused: 1 }));
      await expect(count(page)).toHaveText(message('inbox.selection.count', { n: 1 }, 1));
      await expect(box(row(page, closed.id))).toBeChecked();
      for (const ticket of tickets) {
        await expect.poll(async () => (await agentView(world, ticket.id)).priority).toBe('HIGH');
        await expect(box(row(page, ticket.id))).not.toBeChecked();
      }
    });
  });

  test('marks cards of the board, a range within a column, and moves them by status category, each refused where its workflow has no path', async ({ page }) => {
    const world = await seedWorkspace();
    const first = await statusOf(world);
    const fresh = [await world.openTicket({ body: 'No puedo iniciar sesión desde ayer', subject: 'Sin acceso' }), await world.openTicket({ body: 'No me llega el correo', subject: 'Sin correo' })];
    const working = await world.openTicket({ body: 'La factura sale en blanco', subject: 'Factura vacía' });
    await world.asAgent.ticketsTransition(working.id, { statusId: first('OPEN') });
    await signIn(page, world.agent);
    await page.locator('[data-layout="kanban"]').click();
    await expect(card(page, working.id)).toBeVisible();

    await box(card(page, fresh[0]!.id)).click();
    await box(card(page, fresh[1]!.id)).click({ modifiers: ['Shift'] });
    await box(card(page, working.id)).click();
    await expect(page).toHaveURL(/\/inbox\?(.*&)?layout=kanban(&|$)/);
    await expect(count(page)).toHaveText(message('inbox.selection.count', { n: 3 }, 3));

    expect((await apply(page, 'SET_STATUS_CATEGORY', message('tickets.category.WAITING_CUSTOMER'))).ok()).toBe(true);
    await expect(page.locator('[data-part="bulk-changed"]')).toHaveText(message('inbox.bulk.result.changed', { n: 1 }));
    // ADR-0084 §3: no edge of the flow leads from «Nuevo» to a status that waits for the customer.
    await expect(page.locator('[data-part="bulk-refusal"]')).toHaveText(fresh.map((ticket) => message('inbox.bulk.result.refusedItem', { number: ticket.number, reason: message('errors.NO_TRANSITION_TO_CATEGORY') })));
    await expect.poll(async () => (await agentView(world, working.id)).statusId).toBe(first('WAITING_CUSTOMER'));
    await expect(count(page)).toHaveText(message('inbox.selection.count', { n: 2 }, 2));
  });

  test('discards the selected tickets with one reason, then restores them from the discarded list, which offers only «Restaurar»', async ({ page }) => {
    const world = await seedWorkspace();
    const spam = [await world.openTicket({ body: 'Gane dinero rápido', subject: 'Oferta' }), await world.openTicket({ body: 'Compre ya', subject: 'Promoción' })];
    await signIn(page, world.agent);
    for (const ticket of spam) await box(row(page, ticket.id)).click();
    expect((await apply(page, 'DISCARD', message('tickets.discard.reason.SPAM'))).ok()).toBe(true);
    await expect(page.locator('[data-part="bulk-changed"]')).toHaveText(message('inbox.bulk.result.changed', { n: 2 }));
    for (const ticket of spam) await expect(row(page, ticket.id)).toHaveCount(0);

    await page.goto('/discarded');
    await expect(row(page, spam[0]!.id)).toBeVisible();
    await box(row(page, spam[0]!.id)).click();
    await bar(page).locator('[data-part="selection-all"]').click();
    await expect(bar(page).locator('[data-part^="bulk-action-"]')).toHaveText([message('inbox.bulk.action.RESTORE')]);
    expect((await apply(page, 'RESTORE')).ok()).toBe(true);
    await expect(page.locator('[data-part="bulk-changed"]')).toHaveText(message('inbox.bulk.result.changed', { n: 2 }));
    for (const ticket of spam) await expect.poll(async () => (await agentView(world, ticket.id)).discard ?? null).toBeNull();
  });
});
