import { copy, expect, test } from './support/fixtures.ts';
import type { WidgetHost } from './support/fixtures.ts';

/** Opens the launcher, creates a request and returns its id and number, leaving the thread open. */
async function createRequest(host: WidgetHost, message = 'Algo no funciona.'): Promise<{ ticketId: string; number: string }> {
  await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
  await host.panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
  await host.panel.getByLabel(copy('newTicket.message')).fill(message);
  await host.panel.getByRole('button', { name: copy('newTicket.submit') }).click();
  await host.panel.getByRole('button', { name: copy('newTicket.sent.view') }).click(); // from the confirmation (ADR-0107 point 9)
  await expect(host.panel.locator('[part~="letter-customer"]')).toBeVisible();
  const created = (await host.events()).find((event) => event.type === 'tasuke:ticket-created')?.detail as { ticketId: string; number: string };
  return created;
}

async function reopenThread(host: WidgetHost, number: string): Promise<void> {
  await host.panel.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
  await host.panel.getByRole('button', { name: new RegExp(number) }).click();
}

test.describe('what the customer sees', () => {
  test('only public messages: an internal note never reaches the widget', async ({ host }) => {
    await host.open();
    const { ticketId, number } = await createRequest(host);
    await host.control(`/tickets/${ticketId}/support-reply`, { body: 'Nota interna: revisar los registros del servidor', internal: true });
    await host.control(`/tickets/${ticketId}/support-reply`, { body: 'Estamos revisándolo.' });
    await reopenThread(host, number);
    await expect(host.panel.locator('[part~="letter-support"]')).toHaveText(/Estamos revisándolo\./);
    await expect(host.launcher).not.toContainText('Nota interna');
  });

  test('a reply to a closed request continues in the follow-up the API opened', async ({ host }) => {
    await host.open();
    const { ticketId, number } = await createRequest(host);
    await host.control(`/tickets/${ticketId}/category`, { category: 'CLOSED' });
    await reopenThread(host, number);
    await expect(host.panel.locator('[part~="thread-foot"]')).toContainText(copy('thread.followUpHint')); // said before writing (ADR-0035 §2)
    await host.panel.getByRole('button', { name: copy('thread.writeAgain'), exact: true }).click();
    await expect(host.panel.getByLabel(copy('thread.replyLabel'))).toHaveAccessibleDescription(copy('thread.followUpHint'));
    await host.panel.getByLabel(copy('thread.replyLabel')).fill('Volvió a pasar.');
    await host.panel.getByRole('button', { name: copy('thread.send') }).click();
    const followUp = host.panel.locator('[part~="ticket-number"]');
    await expect(followUp).not.toHaveText(number);
    const followUpNumber = (await followUp.textContent()) ?? '';
    await expect(host.panel.locator('[part~="notice"]')).toHaveText(copy('thread.followUp', { number: followUpNumber }));
    await expect(host.panel.locator('[part~="letter"]')).toHaveText([/Volvió a pasar\./]);
    const replySent = (await host.events()).find((event) => event.type === 'tasuke:reply-sent');
    expect(replySent?.detail).toEqual({ ticketId: expect.not.stringMatching(ticketId), followUp: true });
  });

  test('a conversation that no longer takes messages says so and keeps the text', async ({ host }) => {
    await host.open();
    const { ticketId } = await createRequest(host);
    await host.control(`/tickets/${ticketId}/category`, { category: 'DISCARDED' });
    await host.panel.getByRole('button', { name: copy('thread.reply'), exact: true }).click();
    await host.panel.getByLabel(copy('thread.replyLabel')).fill('¿Hola?');
    await host.panel.getByRole('button', { name: copy('thread.send') }).click();
    await expect(host.panel.getByRole('alert')).toHaveText(copy('errors.CONVERSATION_CLOSED'));
    await expect(host.panel.getByLabel(copy('thread.replyLabel'))).toHaveValue('¿Hola?');
  });

  test('an empty request is not sent and no event fires', async ({ host }) => {
    await host.open();
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await host.panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
    await host.panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    await expect(host.panel.getByText(copy('newTicket.emptyMessage'))).toBeVisible();
    await expect(host.panel.getByLabel(copy('newTicket.message'))).toBeFocused();
    expect((await host.events()).map((event) => event.type)).toEqual(['tasuke:new-ticket-requested']);
  });
});

test.describe('the customer token', () => {
  test('asks the host for a fresh token when the API refuses the current one, and the customer never notices', async ({ host }) => {
    await host.open();
    const { number } = await createRequest(host);
    expect(await host.tokenRequests()).toEqual([false]);
    await host.control('/revoke-tokens');
    await reopenThread(host, number);
    await expect(host.panel.locator('[part~="letter-customer"]')).toBeVisible();
    expect(await host.tokenRequests()).toEqual([false, true]);
  });

});

// The one stamp of the system (brand layer): the hanko seal in the header of a solved request, never in the list.
test.describe('the solved seal', () => {
  test('stamps a solved request in its case card only, and brand="off" removes it, keeping the label', async ({ host }) => {
    await host.open();
    const { ticketId, number } = await createRequest(host);
    await host.control(`/tickets/${ticketId}/category`, { category: 'SOLVED' });
    await reopenThread(host, number);
    await expect(host.panel.locator('[part~="case-card"] [part~="seal"]')).toHaveText('済');
    await expect(host.panel.locator('[part~="case-status-text"]')).toHaveText(copy('thread.caseStatus.SOLVED'));
    await expect(host.panel.getByRole('button', { name: copy('thread.writeAgain'), exact: true })).toBeVisible();
    await expect(host.panel.locator('[part~="header"] [part~="status"]')).toHaveText(copy('status.SOLVED'));
    // ADR-0107 point 15: the status block and the row say when it was solved, from the API's solvedAt.
    await expect(host.panel.locator('[part~="case-status"] [part~="solved-on"]')).toHaveText(/^Resuelta el \d{1,2} \p{L}+/u);
    await host.panel.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
    await expect(host.panel.locator('[part~="ticket"] [part~="status"]')).toHaveText(copy('status.SOLVED'));
    await expect(host.panel.locator('[part~="ticket"] [part~="solved-on"]')).toHaveText(/^Resuelta el \d{1,2} \p{L}+/u);
    await expect(host.panel.locator('[part~="seal"]')).toHaveCount(0);

    await host.open({ brand: 'off' });
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await host.panel.getByRole('button', { name: new RegExp(number) }).click();
    await expect(host.panel.locator('[part~="header"] [part~="status"]')).toHaveText(copy('status.SOLVED'));
    await expect(host.panel.locator('[part~="seal"]')).toHaveCount(0);
  });
});

// R3-stale-list-on-reopen: what changed while the panel was closed is in the list when it opens again.
test.describe('reopening the launcher', () => {
  test('shows a request opened elsewhere while it was closed', async ({ host, request }) => {
    await host.open();
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(host.panel.getByText(copy('myTickets.emptyTitle'))).toBeVisible();
    await host.launcher.getByRole('button', { name: copy('common.close'), exact: true }).click();
    const { token } = (await (await request.get(`/demo/token?customer=${host.customer}`)).json()) as { token: string };
    await request.post('/v1/tickets', { headers: { authorization: `Bearer ${token}`, 'product-key': 'demo-product' }, data: { body: 'Abierta desde otra pestaña' } });
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(host.panel.locator('[part~="ticket"]')).toHaveCount(1);
  });
});
