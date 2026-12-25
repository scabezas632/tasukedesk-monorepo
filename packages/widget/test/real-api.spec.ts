import { createClient } from '@tasuke/sdk';
import { copy, expect, test } from './support/fixtures.ts';
import { widgetUrl } from './support/ports.ts';

/**
 * The widget against the REAL Tasuke Desk API (W5e): the stack of test/support/stack.ts (MongoDB, the API, the development identity provider) with a product that verifies its
 * customers with the public key of the development host (ADR-0023, ADR-0044) and allows the origin of the host page. The page and the API are on different origins, so every
 * call crosses CORS for real. What the API cannot do yet stays on the fake: Support's replies (ReplyToCustomer is Phase 2), a follow-up of a closed request, a revoked token.
 */
test.describe('the widget against the real API', () => {
  test.describe.configure({ mode: 'serial' }); // one worker owns the ports of the stack
  test('a customer opens a request, finds it in the list, reads it and replies, across origins @critical', async ({ host, realStack }) => {
    const { launcher, panel } = host;
    await host.open({ api: { url: realStack.apiUrl, productId: realStack.productId } });
    await launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(panel.getByText(copy('myTickets.emptyTitle'))).toBeVisible();

    await panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
    await panel.getByLabel(copy('newTicket.subject')).fill('No puedo subir el libro de obra');
    await panel.getByLabel(copy('newTicket.message')).fill('Desde el celular se queda cargando.');
    await panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    await panel.getByRole('button', { name: copy('newTicket.sent.view') }).click(); // from the confirmation (ADR-0107 point 9)
    await expect(panel.locator('[part~="letter-customer"]')).toContainText('Desde el celular se queda cargando.');
    const { number } = (await host.events()).find((event) => event.type === 'tasuke:ticket-created')?.detail as { number: string };
    expect(number).toMatch(new RegExp(`^${realStack.prefix}-\\d+$`));

    await panel.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
    await panel.getByRole('button', { name: new RegExp(number) }).click();
    await panel.getByRole('button', { name: copy('thread.reply'), exact: true }).click();
    await panel.getByLabel(copy('thread.replyLabel')).fill('La 4.12.0 en Android.');
    await panel.getByRole('button', { name: copy('thread.send') }).click();
    await expect(panel.locator('[part~="letter"]')).toHaveCount(2);
    await expect(panel.locator('[part~="letter"]').last()).toContainText('La 4.12.0 en Android.');
  });

  // Golden rule 2 on the real stack: an internal note an agent writes never reaches the customer's thread.
  test('never shows an internal note the help desk wrote on the request', async ({ host, realStack }) => {
    await host.open({ api: { url: realStack.apiUrl, productId: realStack.productId } });
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await host.panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
    await host.panel.getByLabel(copy('newTicket.message')).fill('Algo no funciona.');
    await host.panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    await host.panel.getByRole('button', { name: copy('newTicket.sent.view') }).click(); // from the confirmation (ADR-0107 point 9)
    await expect(host.panel.locator('[part~="letter-customer"]')).toBeVisible();
    const { ticketId, number } = (await host.events()).find((event) => event.type === 'tasuke:ticket-created')?.detail as { ticketId: string; number: string };
    const agent = createClient({ baseUrl: realStack.apiUrl, auth: { type: 'bearer', getToken: () => realStack.agentToken } });
    await agent.ticketsAddNote(ticketId, { body: 'Nota interna: revisar los registros' });
    await host.panel.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
    await host.panel.getByRole('button', { name: new RegExp(number) }).click();
    await expect(host.panel.locator('[part~="letter"]')).toHaveCount(1);
    await expect(host.launcher).not.toContainText('Nota interna');
  });

  // ADR-0044: a product whose allowed origins exclude the page cannot be used from it. The API refuses the request for its origin (403 ORIGIN_NOT_ALLOWED, with no
  // CORS header), the browser keeps the answer from the page, and the customer is told to check the connection.
  test('cannot be used from a page whose origin the product does not allow: the API refuses it for its origin', async ({ host, realStack, request }) => {
    await host.open({ api: { url: realStack.apiUrl, productId: realStack.closedProductId } });
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(host.panel.getByRole('alert')).toContainText(copy('errors.NETWORK')); // the browser keeps the refusal from the page

    // Why: the same call with the page's origin is refused for its origin, with no CORS header to let the page read it ...
    const { token } = (await (await request.get(`/demo/token?customer=${host.customer}`)).json()) as { token: string };
    const call = (origin: string) => request.get(`${realStack.apiUrl}/v1/me/tickets`, { headers: { origin, 'product-key': realStack.closedProductId, authorization: `Bearer ${token}` } });
    const refused = await call(widgetUrl);
    expect(refused.status()).toBe(403);
    expect(await refused.json()).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
    expect(refused.headers()['access-control-allow-origin']).toBeUndefined();
    // ... while from the origin the product allows, the call passes the origin check and is judged on its token (an issuer of another product: 401).
    const elsewhere = await call('https://elsewhere.example.com');
    expect(elsewhere.status()).toBe(401);
    expect(elsewhere.headers()['access-control-allow-origin']).toBe('https://elsewhere.example.com');
  });

  // W6 on the real API: the topic cascade (ADR-0042) files the request under the deepest topic chosen; the list and the thread show the customer's subject and the label of
  // the status category (ADR-0043).
  test('files the request under the topic chosen in the cascade, and shows its subject and status label @critical', async ({ host, realStack }) => {
    const { launcher, panel } = host;
    await host.open({ api: { url: realStack.apiUrl, productId: realStack.productId } });
    await launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
    await panel.getByLabel(copy('newTicket.topic')).selectOption({ label: 'Aplicación móvil' });
    await panel.getByLabel(copy('newTicket.subtopic', { name: 'Aplicación móvil' })).selectOption({ label: 'Inicio de sesión' });
    await expect(panel.locator('[part~="topic-path"]')).toHaveText('Aplicación móvil › Inicio de sesión');
    await panel.getByLabel(copy('newTicket.subject')).fill('No puedo entrar con mi correo');
    await panel.getByLabel(copy('newTicket.message')).fill('Desde ayer me pide iniciar sesión de nuevo.');
    await panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    await panel.getByRole('button', { name: copy('newTicket.sent.view') }).click(); // from the confirmation (ADR-0107 point 9)
    await expect(panel.getByRole('heading', { name: 'No puedo entrar con mi correo' })).toBeVisible();
    await expect(panel.locator('[part~="header"] [part~="status"]')).toHaveText(copy('status.NEW'));
    const { ticketId, number } = (await host.events()).find((event) => event.type === 'tasuke:ticket-created')?.detail as { ticketId: string; number: string };
    const agent = createClient({ baseUrl: realStack.apiUrl, auth: { type: 'bearer', getToken: () => realStack.agentToken } });
    expect(await agent.ticketsGet(ticketId)).toMatchObject({ topicId: realStack.topics.login, subject: 'No puedo entrar con mi correo' });

    await panel.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
    const row = panel.locator('[part~="ticket"]').filter({ hasText: number });
    await expect(row.locator('[part~="ticket-subject"]')).toHaveText('No puedo entrar con mi correo');
    await expect(row.locator('[part~="status"]')).toHaveText(copy('status.NEW'));
  });

  // ADR-0170 §4 on the real API: an article written in Dojo reaches the form of a product that turned the suggestions on, its image included, across origins; nothing before.
  test('offers a published article for the topic once the product turns it on, and opens it with its image, and tells the agent what was read and the editor how it did @critical', async ({ host, realStack }) => {
    const agent = createClient({ baseUrl: realStack.apiUrl, auth: { type: 'bearer', getToken: () => realStack.agentToken } });
    const { launcher, panel } = host;
    const openTopic = async (): Promise<void> => {
      await host.open({ api: { url: realStack.apiUrl, productId: realStack.productId } });
      await launcher.getByRole('button', { name: copy('launcher.open') }).click();
      const form = host.page.waitForResponse((response) => new URL(response.url()).pathname === '/v1/me/form' && response.request().method() === 'GET');
      await panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
      await (await form).finished();
      await panel.getByLabel(copy('newTicket.topic')).selectOption({ label: 'Aplicación móvil' });
    };
    await host.page.goto('/');
    const png = await host.page.screenshot({ clip: { x: 0, y: 0, width: 200, height: 100 } });
    const { id: imageId } = await agent.articleImagesUpload(realStack.productId, { file: new File([new Uint8Array(png)], 'perfil.png', { type: 'image/png' }) });
    const { id, version } = await agent.articlesCreate({
      productId: realStack.productId,
      title: 'Recuperar el acceso',
      summary: 'Cuando la aplicación pide iniciar sesión otra vez.',
      text: `Abre tu perfil.\n\n![La pantalla de Perfil](attachment:${imageId})`,
      topicIds: [realStack.topics.app],
      language: 'es',
    });
    await agent.articlesPublish(id, { expectedVersion: version });

    await openTopic();
    await expect(panel.getByLabel(copy('newTicket.subtopic', { name: 'Aplicación móvil' }))).toBeVisible();
    await expect(panel.locator('[part~="articles"]')).toHaveCount(0); // off by default

    await agent.knowledgeProductsChangeSettings(realStack.productId, { suggestsArticles: true });
    try {
      await openTopic();
      await panel.getByRole('button', { name: /Recuperar el acceso/ }).click();
      const image = panel.getByRole('img', { name: 'La pantalla de Perfil' });
      await expect(image).toBeVisible();
      await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(200);
      await panel.getByRole('button', { name: copy('articles.no') }).click();
      await expect(panel.getByRole('button', { name: /Recuperar el acceso/ })).toBeFocused();

      // And the agent who reads the request sees what the customer had read, with their answer.
      await panel.getByLabel(copy('newTicket.message')).fill('Sigo sin poder entrar');
      const sent = host.page.waitForResponse((response) => new URL(response.url()).pathname === '/v1/tickets' && response.request().method() === 'POST');
      await panel.getByRole('button', { name: copy('newTicket.submit') }).click();
      const { id: ticketId } = (await (await sent).json()) as { id: string };
      await expect
        .poll(async () => (await agent.articleReadingsOfTicket(ticketId)).items.map(({ articleId, title, resolved }) => ({ articleId, title, resolved })), { timeout: 15_000 })
        .toEqual([{ articleId: id, title: 'Recuperar el acceso', resolved: false }]);

      // And who publishes sees how the article did: shown once for the request, however often it was suggested.
      const day = 24 * 60 * 60 * 1000;
      const { items } = await agent.knowledgeProductsIndicators(realStack.productId, { from: new Date(Date.now() - day).toISOString(), to: new Date(Date.now() + day).toISOString() });
      expect(items.find(({ articleId }) => articleId === id)).toMatchObject({ shown: 1, opened: 1, resolved: 0, unresolved: 1, tickets: 1 });
    } finally {
      await agent.knowledgeProductsChangeSettings(realStack.productId, { suggestsArticles: false });
    }
  });
});
