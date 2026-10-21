import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

const detail = (page: Page): Locator => page.getByRole('region', { name: message('tickets.detail.label') });
const dialog = (page: Page): Locator => page.getByRole('dialog', { name: message('tickets.commonReply.title') });
const outcomes = (page: Page): Locator => dialog(page).locator('[data-common-reply-ticket]');
const isCommonReplyCall = (method: string, path: (pathname: string) => boolean) => (response: { request(): { method(): string }; url(): string }): boolean =>
  response.request().method() === method && path(new URL(response.url()).pathname);

/**
 * The common reply (ADR-0076 §3-5), on the real API and its scheduler: the help desk opens «Responder a los relacionados» from a ticket with related tickets, sees exactly who receives
 * it, sends one text, undoes the whole send with one press before the shared window ends (every reply cancelled), sends it again and sees every reply leave. The tickets came from an
 * API key, so each reply is delivered as soon as the shared window ends (no mailbox in the stack).
 */
test.describe('the common reply', () => {
  test('lists the recipients, undoes the whole send with one press, then sends it again and every reply leaves @critical', async ({ page }) => {
    test.setTimeout(120_000);
    const world = await seedWorkspace();
    const main = await world.openTicket({ body: 'El portal no carga', subject: 'Caída del portal' });
    const second = await world.openTicket({ body: 'No puedo entrar', subject: 'Portal caído' });
    const third = await world.openTicket({ body: 'Error 500', subject: 'Error al entrar' });
    await world.asAgent.relatedTicketsRelate(main.id, { relatedTicketId: second.id });
    await world.asAgent.relatedTicketsRelate(main.id, { relatedTicketId: third.id });
    await signIn(page, world.agent);

    await test.step('the dialog lists the ticket and its related tickets, all checked, before anything is sent', async () => {
      const relatedRead = page.waitForResponse(isCommonReplyCall('GET', (path) => path === `/api/tickets/${main.id}/related-tickets`));
      await page.goto(`/inbox/${main.id}`);
      await expect(detail(page).locator('[data-part="number"]')).toHaveText(main.number);
      expect((await relatedRead).ok()).toBe(true);
      await detail(page).getByRole('button', { name: message('tickets.actions.more') }).click();
      await page.getByRole('button', { name: message('tickets.related.replyAll') }).click();
      for (const ticket of [main, second, third]) await expect(dialog(page).locator(`[data-recipient="${ticket.id}"] input[type="checkbox"]`)).toBeChecked();
      await expect(dialog(page).locator('[data-part="common-reply-privacy"]')).toHaveText(message('tickets.commonReply.privacy'));
    });

    await test.step('sent, the one «Deshacer» cancels every reply before the shared window ends', async () => {
      await dialog(page).getByRole('textbox', { name: message('tickets.commonReply.body') }).fill('Ya restablecimos el portal');
      const sent = page.waitForResponse(isCommonReplyCall('POST', (path) => path === '/api/common-replies'));
      await dialog(page).getByRole('button', { name: message('tickets.commonReply.submit', { count: 3 }).split(' | ')[1]! }).click();
      expect((await sent).ok()).toBe(true);
      await expect(outcomes(page)).toHaveCount(3);
      const cancelled = page.waitForResponse(isCommonReplyCall('POST', (path) => path.endsWith('/cancel')));
      await dialog(page).getByRole('button', { name: message('tickets.commonReply.undo') }).click();
      expect((await cancelled).ok()).toBe(true);
      await expect(dialog(page).locator('[data-part="common-reply-status"]')).toHaveText(message('tickets.commonReply.status.CANCELLED'));
      for (const row of await outcomes(page).all()) await expect(row).toHaveAttribute('data-outcome', 'CANCELLED', { timeout: 20_000 });
      await expect(dialog(page).getByRole('button', { name: message('tickets.commonReply.undo') })).toHaveCount(0);
    });

    await test.step('sent again with the same text, every reply leaves at the shared instant', async () => {
      await dialog(page).getByRole('button', { name: message('tickets.commonReply.sendAgain') }).click();
      await expect(dialog(page).getByRole('textbox', { name: message('tickets.commonReply.body') })).toHaveValue('Ya restablecimos el portal');
      await expect(dialog(page).locator(`[data-recipient="${third.id}"] input[type="checkbox"]`)).toBeChecked(); // the group was read again
      const sent = page.waitForResponse(isCommonReplyCall('POST', (path) => path === '/api/common-replies'));
      await dialog(page).getByRole('button', { name: message('tickets.commonReply.submit', { count: 3 }).split(' | ')[1]! }).click();
      expect((await sent).ok()).toBe(true);
      await expect(outcomes(page)).toHaveCount(3);
      for (const row of await outcomes(page).all()) await expect(row).toHaveAttribute('data-outcome', 'SENT', { timeout: 60_000 });
      await expect(dialog(page).getByRole('button', { name: message('tickets.commonReply.undo') })).toHaveCount(0);
    });

    await test.step('each ticket has the reply in its own conversation', async () => {
      const ticket = await world.asAgent.ticketsGet(third.id);
      const bodies = ticket.viewer === 'AGENT' ? ticket.messages.filter((each) => each.reply?.status === 'SENT').map((each) => each.body) : [];
      expect(bodies).toEqual(['Ya restablecimos el portal']);
    });
  });
});
