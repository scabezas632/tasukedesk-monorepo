import { copy, expect, test } from './support/fixtures.ts';
import type { Locale } from '../src/i18n/messages.ts';

for (const lang of ['es', 'en'] as const satisfies readonly Locale[]) {
  test.describe(`a customer through the launcher (${lang})`, () => {
    test('opens a request, finds it in the list, reads Support and replies in place @critical', async ({ host }) => {
      const { launcher, panel } = host;
      const t = (key: Parameters<typeof copy>[0], params?: Record<string, string>) => copy(key, params, lang);
      await host.open({ lang });

      await test.step('the launcher opens on an empty list', async () => {
        await launcher.getByRole('button', { name: t('launcher.open') }).click();
        await expect(launcher.getByRole('dialog', { name: t('launcher.title') })).toBeVisible();
        await expect(panel.getByText(t('myTickets.emptyTitle'))).toBeVisible();
      });

      await test.step('the customer opens a request and opens it from the confirmation', async () => {
        await panel.getByRole('button', { name: t('myTickets.newTicket') }).click();
        await expect(panel.getByLabel(t('newTicket.subject'))).toBeFocused();
        await panel.getByLabel(t('newTicket.subject')).fill('No puedo subir el libro de obra');
        await panel.getByLabel(t('newTicket.message')).fill('Desde el celular se queda cargando.');
        await panel.getByRole('button', { name: t('newTicket.submit') }).click();
        await panel.getByRole('button', { name: t('newTicket.sent.view') }).click(); // from the confirmation (ADR-0107 point 9)
        await expect(panel.locator('[part~="letter-customer"]')).toContainText('Desde el celular se queda cargando.');
        await expect(panel.getByRole('heading', { name: t('thread.you') })).toBeVisible();
      });

      const created = (await host.events()).find((event) => event.type === 'tasuke:ticket-created')?.detail;
      expect(created).toEqual({ ticketId: expect.any(String), number: expect.stringMatching(/^[A-Z]{2,5}-\d+$/) });
      const { ticketId, number } = created as { ticketId: string; number: string };

      await test.step('Support answers and the customer reads it from the list', async () => {
        await host.control(`/tickets/${ticketId}/support-reply`, { body: '¿Qué versión de la aplicación tienes?' });
        await panel.getByRole('button', { name: t('launcher.back'), exact: true }).click();
        await panel.getByRole('button', { name: new RegExp(number) }).click();
        await expect(panel.locator('[part~="letter-support"]')).toContainText('¿Qué versión de la aplicación tienes?');
        await expect(panel.locator('[part~="letter"] h4')).toHaveText([t('thread.you'), t('thread.support')]);
      });

      await test.step('the customer replies from the reply view, and is back on the request', async () => {
        await panel.getByRole('button', { name: t('thread.reply'), exact: true }).click();
        await expect(launcher.locator('#launcher-title')).toHaveText(t('thread.reply'));
        await panel.getByLabel(t('thread.replyLabel')).fill('La 4.12.0 en Android.');
        await panel.getByRole('button', { name: t('thread.send') }).click();
        await expect(panel.locator('[part~="letter"]')).toHaveCount(3);
        await expect(panel.locator('[part~="letter"]').last()).toContainText('La 4.12.0 en Android.');
        await expect(panel.getByRole('status').filter({ hasText: t('thread.sent') })).toBeVisible();
        await expect(panel.getByLabel(t('thread.replyLabel'))).toHaveCount(0);
        await expect(panel.getByRole('button', { name: t('thread.reply'), exact: true })).toBeFocused();
        await expect(launcher.locator('#launcher-title')).toHaveText(t('launcher.title'));
      });

      expect((await host.events()).map((event) => event.type)).toEqual([
        'tasuke:new-ticket-requested',
        'tasuke:ticket-created',
        'tasuke:ticket-selected', // «Ver la consulta» on the confirmation
        'tasuke:ticket-selected', // the request, from the list
        'tasuke:reply-sent',
      ]);
    });
  });
}
