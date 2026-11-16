import type { Page } from '@playwright/test';
import { copy, expect, test } from './support/fixtures.ts';
import type { WidgetHost } from './support/fixtures.ts';
import type { Locale } from '../src/i18n/messages.ts';

/** Opens the launcher, creates a request and returns its id, leaving the thread open. */
async function createRequest(host: WidgetHost, locale: Locale): Promise<string> {
  await host.launcher.getByRole('button', { name: copy('launcher.open', undefined, locale) }).click();
  await host.panel.getByRole('button', { name: copy('myTickets.newTicket', undefined, locale) }).click();
  await host.panel.getByLabel(copy('newTicket.message', undefined, locale)).fill('No puedo entrar.');
  await host.panel.getByRole('button', { name: copy('newTicket.submit', undefined, locale) }).click();
  await host.panel.getByRole('button', { name: copy('newTicket.sent.view', undefined, locale) }).click();
  await expect(host.panel.locator('[part~="letter-customer"]')).toBeVisible();
  const created = (await host.events()).find((event) => event.type === 'tasuke:ticket-created')?.detail as { ticketId: string };
  return created.ticketId;
}

/**
 * The ticket moved to another product (ADR-0095 section 7): the fake discards it, and a reply gets what the real API answers for a moved ticket, `CONVERSATION_CLOSED` with the
 * fixed reason `MOVED` and no values. The fake knows no moves, so that one answer is given here.
 */
async function moveAway(host: WidgetHost, page: Page, ticketId: string): Promise<void> {
  await host.control(`/tickets/${ticketId}/category`, { category: 'DISCARDED' });
  await page.route(`**/v1/tickets/${ticketId}/messages`, (route) =>
    route.request().method() !== 'POST'
      ? route.fallback()
      : route.fulfill({
          status: 409,
          contentType: 'application/problem+json',
          json: { type: 'https://errors.tasuke.example.test/conversation-closed', title: 'CONVERSATION_CLOSED', status: 409, detail: 'Closed', instance: `/v1/tickets/${ticketId}/messages`, code: 'CONVERSATION_CLOSED', reason: 'MOVED' },
        }),
  );
}

test.describe('a request moved to another product', () => {
  for (const locale of ['es', 'en'] as const) {
    test(`a reply says the request moved to another support team and keeps the text (${locale})`, async ({ host, page }) => {
      await host.open({ lang: locale });
      const ticketId = await createRequest(host, locale);
      await moveAway(host, page, ticketId);
      const text = 'Sigue sin funcionar.';
      await host.panel.getByRole('button', { name: copy('thread.reply', undefined, locale), exact: true }).click();
      await host.panel.getByLabel(copy('thread.replyLabel', undefined, locale)).fill(text);
      await host.panel.getByRole('button', { name: copy('thread.send', undefined, locale) }).click();
      await expect(host.panel.getByRole('alert')).toHaveText(copy('errors.CONVERSATION_MOVED', undefined, locale));
      await expect(host.panel.getByLabel(copy('thread.replyLabel', undefined, locale))).toHaveValue(text);
      expect((await host.events()).map((event) => event.type)).not.toContain('tasuke:reply-sent');
    });
  }
});
