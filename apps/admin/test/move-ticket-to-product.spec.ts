import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import { specialistOf } from './support/specialist';

const detail = (page: Page): Locator => page.getByRole('region', { name: message('tickets.detail.label') });
const moreActions = (page: Page): Locator => detail(page).getByRole('button', { name: message('tickets.actions.more') });
const toast = (page: Page, text: string): Locator => page.getByRole('status').filter({ hasText: text });
const isPost = (path: RegExp) => (response: { request(): { method(): string }; url(): string }) => response.request().method() === 'POST' && path.test(new URL(response.url()).pathname);

async function openTicket(page: Page, ticket: { id: string; number: string }): Promise<void> {
  await page.goto(`/inbox/${ticket.id}`);
  await expect(detail(page).locator('[data-part="number"]')).toHaveText(ticket.number);
}

/** «Mover a otro producto» from «Más acciones»: the dialog of this ticket, once the destinations were read. */
async function openMoveDialog(page: Page, number: string): Promise<Locator> {
  await moreActions(page).click();
  await detail(page).locator('[data-part="move-to-product"]').click();
  const dialog = page.getByRole('dialog', { name: message('tickets.move.title', { number }) });
  await expect(dialog.locator('#move-product')).toBeVisible();
  return dialog;
}

/**
 * Moving a ticket to another product (ADR-0095 sections 4, 5, 9 and 10), on the real API: the help desk of the origin chooses the destination among every product of the
 * organization that takes tickets, without a role there. The panel stays on the origin, now discarded and linked to the new ticket, which only the destination's agents read.
 */
test.describe('move a ticket to another product', () => {
  test('the help desk moves a ticket with one of its notes, stays on the origin with a toast and sees the link to the new ticket @critical', async ({ page }) => {
    test.setTimeout(120_000);
    const [origin, destination] = await Promise.all([seedWorkspace(), seedWorkspace()]);
    const ticket = await origin.openTicket({ body: 'No puedo descargar mis facturas', subject: 'Facturas' });
    const carried = 'La cuenta del cliente vive en el otro producto';
    const kept = 'Revisado con el equipo de este producto';
    await origin.asAgent.ticketsAddNote(ticket.id, { body: carried });
    await origin.asAgent.ticketsAddNote(ticket.id, { body: kept });
    await signIn(page, origin.agent);
    await openTicket(page, ticket);

    const dialog = await openMoveDialog(page, ticket.number);
    await test.step('chooses the product, a topic, the reason and the one note to carry', async () => {
      await dialog.locator('#move-product').selectOption(destination.productId);
      await dialog.locator('#move-topic').selectOption(destination.topics.billing);
      await dialog.getByLabel(message('tickets.move.reason')).fill('El cliente es del otro producto');
      const notes = dialog.locator('[data-part="move-notes"]');
      await expect(notes.getByRole('checkbox')).toHaveCount(2);
      await notes.getByRole('checkbox', { name: new RegExp(carried) }).check();
    });

    const moved = page.waitForResponse(isPost(/^\/api\/tickets\/[^/]+\/product-move$/));
    await dialog.getByRole('button', { name: message('tickets.move.submit') }).click();
    const answer = (await (await moved).json()) as { toTicketId: string; number: string };

    await test.step('the panel stays on the origin, says the new number and links to it', async () => {
      await expect(toast(page, message('tickets.toast.movedToProduct', { number: answer.number }))).toBeVisible();
      await expect(dialog).toHaveCount(0);
      await expect(detail(page).locator('[data-part="number"]')).toHaveText(ticket.number);
      await expect(detail(page).locator('[data-part="ticket-links"]')).toContainText(message('tickets.links.movedTo', { number: answer.number }));
    });

    await test.step('the new ticket is in the destination, on its topic, with only the chosen note', async () => {
      const opened = await destination.asAgent.ticketsGet(answer.toTicketId);
      expect(opened.number).toBe(answer.number);
      expect(opened.viewer === 'AGENT' ? opened.topicId : undefined).toBe(destination.topics.billing);
      const bodies = opened.messages.map((item) => item.body);
      expect(bodies).toContain(carried);
      expect(bodies).not.toContain(kept);
    });
  });

  test('a refused move says why in the dialog and keeps what was typed', async ({ page }) => {
    test.setTimeout(120_000);
    const [origin, destination] = await Promise.all([seedWorkspace(), seedWorkspace()]);
    const tomas = await specialistOf(origin);
    const ticket = await origin.openTicket({ body: 'El portal no carga', subject: 'Portal' });
    await signIn(page, origin.agent);
    await openTicket(page, ticket);

    const dialog = await openMoveDialog(page, ticket.number);
    await dialog.locator('#move-product').selectOption(destination.productId);
    const reason = dialog.getByLabel(message('tickets.move.reason'));
    await reason.fill('Es del otro producto');
    // Escalated while the dialog is open: the API refuses the move (ADR-0095 section 2), whatever the panel read before.
    await origin.asAgent.ticketEscalationsEscalate(ticket.id, { teamId: tomas.teamId, reason: 'Caída', summary: 'El portal no carga' });
    await dialog.getByRole('button', { name: message('tickets.move.submit') }).click();

    await expect(dialog.locator('[data-part="move-error"]')).toHaveText(message('tickets.move.notMovable.OPEN_ESCALATIONS'));
    await expect(reason).toHaveValue('Es del otro producto');
    await expect(dialog.locator('#move-product')).toHaveValue(destination.productId);
  });

  test('«Dividir» opens the new ticket in another product after retrying the list of products, and the message links to it @critical', async ({ page }) => {
    test.setTimeout(120_000);
    const [origin, destination] = await Promise.all([seedWorkspace(), seedWorkspace()]);
    const ticket = await origin.openTicket({ body: 'Además, no me llegan los correos del otro sistema', subject: 'Dos consultas' });
    // The destinations cannot be read until the retry: every read fails at the panel's server (ofetch retries a failed GET once by itself), then they reach the API.
    let failing = true;
    await page.route('**/api/ticket-move-targets', (route) =>
      failing ? route.fulfill({ status: 503, contentType: 'application/problem+json', json: { type: 'about:blank', title: 'Unavailable', status: 503, code: 'API_UNREACHABLE' } }) : route.continue(),
    );
    await signIn(page, origin.agent);
    await openTicket(page, ticket);

    await detail(page).locator('[data-part="split"]').first().click();
    const dialog = page.getByRole('dialog', { name: message('tickets.message.splitTitle') });

    await test.step('a failed read of the products offers a retry, and the retry brings the product choice', async () => {
      await expect(dialog).toContainText(message('tickets.split.productsFailed'));
      await expect(dialog.locator('#split-product')).toHaveCount(0);
      failing = false;
      const read = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/ticket-move-targets');
      await dialog.locator('[data-part="split-retry"]').click();
      expect((await read).ok()).toBe(true);
      await expect(dialog.locator('#split-product')).toBeVisible();
    });

    await test.step('chooses the other product, a topic and the reason', async () => {
      await dialog.locator('#split-product').selectOption(destination.productId);
      await expect(dialog.locator('[data-part="split-other-product"]')).toHaveText(message('tickets.split.otherProductHelp'));
      await dialog.locator('#split-topic').selectOption(destination.topics.billing);
      await dialog.getByLabel(message('tickets.move.reason')).fill('Los correos son del otro producto');
    });

    const split = page.waitForResponse(isPost(/^\/api\/tickets\/[^/]+\/messages\/[^/]+\/split$/));
    await dialog.locator('[data-part="confirm-split"]').click();
    const opened = (await (await split).json()) as { id: string; number: string };

    await test.step('the panel stays on this ticket, says the new number and the message links to it', async () => {
      await expect(toast(page, message('tickets.toast.splitToProduct', { number: opened.number }))).toBeVisible();
      await expect(dialog).toHaveCount(0);
      await expect(detail(page).locator('[data-part="number"]')).toHaveText(ticket.number);
      await expect(detail(page).locator('[data-part="message-links"]')).toContainText(message('tickets.links.splitTo', { number: opened.number }));
      const created = await destination.asAgent.ticketsGet(opened.id);
      expect(created.viewer === 'AGENT' ? created.topicId : undefined).toBe(destination.topics.billing);
    });
  });
});
