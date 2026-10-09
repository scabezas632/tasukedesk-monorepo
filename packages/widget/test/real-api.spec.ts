import { createClient } from '@tasuke/sdk';
import { copy, expect, test } from './support/fixtures.ts';
import { realStack } from './support/real-stack.ts';

/**
 * The widget against the REAL Tasuke Desk API (W5e): the stack of test/support/stack.ts (MongoDB, the API, the development identity provider) with a product that verifies its
 * customers with the public key of the development host (ADR-0023, ADR-0044) and allows the origin of the host page. The page and the API are on different origins, so every
 * call crosses CORS for real. What the API cannot do yet stays on the fake: Support's replies (ReplyToCustomer is Phase 2), a follow-up of a closed request, a revoked token.
 */
test.describe('the widget against the real API', () => {
  test('a customer opens a request, finds it in the list, reads it and replies, across origins @critical', async ({ host }) => {
    const { launcher, panel } = host;
    await host.open({ api: 'real' });
    await launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(panel.getByText(copy('myTickets.emptyTitle'))).toBeVisible();

    await panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
    await panel.getByLabel(copy('newTicket.subject')).fill('No puedo subir el libro de obra');
    await panel.getByLabel(copy('newTicket.message')).fill('Desde el celular se queda cargando.');
    await panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    await expect(panel.locator('[part~="letter-customer"]')).toContainText('Desde el celular se queda cargando.');
    const { number } = (await host.events()).find((event) => event.type === 'tasuke:ticket-created')?.detail as { number: string };
    expect(number).toMatch(new RegExp(`^${realStack().prefix}-\\d+$`));

    await panel.getByRole('button', { name: copy('launcher.back') }).click();
    await panel.getByRole('button', { name: new RegExp(number) }).click();
    await panel.getByLabel(copy('thread.replyLabel')).fill('La 4.12.0 en Android.');
    await panel.getByRole('button', { name: copy('thread.send') }).click();
    await expect(panel.locator('[part~="letter"]')).toHaveCount(2);
    await expect(panel.locator('[part~="letter"]').last()).toContainText('La 4.12.0 en Android.');
  });

  // Golden rule 2 on the real stack: an internal note an agent writes never reaches the customer's thread.
  test('never shows an internal note the help desk wrote on the request', async ({ host }) => {
    await host.open({ api: 'real' });
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await host.panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
    await host.panel.getByLabel(copy('newTicket.message')).fill('Algo no funciona.');
    await host.panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    await expect(host.panel.locator('[part~="letter-customer"]')).toBeVisible();
    const { ticketId, number } = (await host.events()).find((event) => event.type === 'tasuke:ticket-created')?.detail as { ticketId: string; number: string };
    const agent = createClient({ baseUrl: realStack().apiUrl, auth: { type: 'bearer', getToken: () => realStack().agentToken } });
    await agent.ticketsAddNote(ticketId, { body: 'Nota interna: revisar los registros' });
    await host.panel.getByRole('button', { name: copy('launcher.back') }).click();
    await host.panel.getByRole('button', { name: new RegExp(number) }).click();
    await expect(host.panel.locator('[part~="letter"]')).toHaveCount(1);
    await expect(host.launcher).not.toContainText('Nota interna');
  });

  // ADR-0044: a product that does not allow the page's origin cannot be used from it; the browser blocks the call and the customer is told to check the connection.
  test('cannot be used from a page whose origin the product does not allow', async ({ host }) => {
    await host.open({ api: 'real', product: realStack().closedProductId });
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(host.panel.getByRole('alert')).toContainText(copy('errors.NETWORK'));
  });
});
