import { createClient } from '@tasuke/sdk';
import type { Page } from '@playwright/test';
import { copy, expect, test } from './support/fixtures.ts';
import { widgetUrl } from './support/ports.ts';
import type { RealStack } from './support/real-stack.ts';

const agentOf = (stack: RealStack) => createClient({ baseUrl: stack.apiUrl, auth: { type: 'bearer', getToken: () => stack.agentToken } });

/** An article of the topic «Aplicación móvil», written, illustrated (200 pixels wide) and published by an agent, as in Dojo. Answers its id. */
async function publishArticle(page: Page, stack: RealStack, article: { title: string; summary: string; opening: string }): Promise<string> {
  const agent = agentOf(stack);
  await page.goto('/');
  const png = await page.screenshot({ clip: { x: 0, y: 0, width: 200, height: 100 } });
  const { id: imageId } = await agent.articleImagesUpload(stack.productId, { file: new File([new Uint8Array(png)], 'perfil.png', { type: 'image/png' }) });
  const { id, version } = await agent.articlesCreate({
    productId: stack.productId,
    title: article.title,
    summary: article.summary,
    text: `${article.opening}\n\n![La pantalla de Perfil](attachment:${imageId})`,
    topicIds: [stack.topics.app],
    language: 'es',
  });
  await agent.articlesPublish(id, { expectedVersion: version });
  return id;
}

/** How an article did around now, as who publishes sees it. */
async function indicatorsOf(stack: RealStack, id: string) {
  const day = 24 * 60 * 60 * 1000;
  const { items } = await agentOf(stack).knowledgeProductsIndicators(stack.productId, { from: new Date(Date.now() - day).toISOString(), to: new Date(Date.now() + day).toISOString() });
  return items.find(({ articleId }) => articleId === id);
}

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
    const agent = agentOf(realStack);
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
    const agent = agentOf(realStack);
    expect(await agent.ticketsGet(ticketId)).toMatchObject({ topicId: realStack.topics.login, subject: 'No puedo entrar con mi correo' });

    await panel.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
    const row = panel.locator('[part~="ticket"]').filter({ hasText: number });
    await expect(row.locator('[part~="ticket-subject"]')).toHaveText('No puedo entrar con mi correo');
    await expect(row.locator('[part~="status"]')).toHaveText(copy('status.NEW'));
  });

  // ADR-0170 §4 on the real API: an article written in Dojo reaches the form of a product that turned the suggestions on, its image included, across origins; nothing before.
  test('offers a published article for the topic once the product turns it on, and opens it with its image, and tells the agent what was read and the editor how it did @critical', async ({ host, realStack }) => {
    const agent = agentOf(realStack);
    const { launcher, panel } = host;
    const openTopic = async (): Promise<void> => {
      await host.open({ api: { url: realStack.apiUrl, productId: realStack.productId } });
      await launcher.getByRole('button', { name: copy('launcher.open') }).click();
      const form = host.page.waitForResponse((response) => new URL(response.url()).pathname === '/v1/me/form' && response.request().method() === 'GET');
      await panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
      await (await form).finished();
      await panel.getByLabel(copy('newTicket.topic')).selectOption({ label: 'Aplicación móvil' });
    };
    const id = await publishArticle(host.page, realStack, { title: 'Recuperar el acceso', summary: 'Cuando la aplicación pide iniciar sesión otra vez.', opening: 'Abre tu perfil.' });

    await openTopic();
    await expect(panel.getByLabel(copy('newTicket.subtopic', { name: 'Aplicación móvil' }))).toBeVisible();
    await expect(panel.locator('[part~="articles"]')).toHaveCount(0); // off by default

    await agent.knowledgeProductsChangeSettings(realStack.productId, { suggestsArticles: true });
    try {
      await openTopic();
      await panel.locator('[part~="articles-toggle"]').click();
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
      expect(await indicatorsOf(realStack, id)).toMatchObject({ shown: 1, opened: 1, resolved: 0, unresolved: 1, tickets: 1, academy: { opened: 0, resolved: 0, unresolved: 0 } });
    } finally {
      await agent.knowledgeProductsChangeSettings(realStack.productId, { suggestsArticles: false });
    }
  });

  // ADR-0170 §8 on the real API: the academy shows what is published whether or not the widget suggests it, finds it by a word of its text, and what is read there counts apart.
  test('shows a published article in the academy of the product, finds it by its text and counts what its reader answered @critical', async ({ page, host, realStack }) => {
    const agent = agentOf(realStack);
    const id = await publishArticle(page, realStack, { title: 'Trabajar sin conexión', summary: 'Qué puedes registrar sin señal.', opening: 'La libreta guarda tus avances hasta que vuelve la señal.' });
    await agent.knowledgeProductsChangeSettings(realStack.productId, { academyName: 'Academia de prueba' });
    try {
      const query = new URLSearchParams({ customer: host.customer, api: realStack.apiUrl, product: realStack.productId });
      await page.goto(`/harness/academy.html?${query.toString()}`);
      const academy = page.locator('tasuke-academy');
      await expect(academy.getByRole('navigation', { name: 'Academia de prueba' })).toBeVisible();
      await academy.locator('[part~="topic-button"]').filter({ hasText: 'Aplicación móvil' }).click();
      await expect(academy.getByRole('button', { name: /Trabajar sin conexión/ })).toBeVisible();

      await academy.getByRole('searchbox', { name: copy('academy.search') }).fill('libreta');
      await expect(academy.locator('[part~="found"]')).toHaveText(copy('academy.foundOne', { words: 'libreta' }));
      const found = academy.locator('[part~="results"]').getByRole('button', { name: /Trabajar sin conexión/ });
      await expect(found.locator('strong')).toHaveText('libreta'); // where the text of the article says it
      await found.click();
      const image = academy.getByRole('img', { name: 'La pantalla de Perfil' });
      await expect(image).toBeVisible();
      await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(200);
      await academy.getByRole('button', { name: copy('academy.yes'), exact: true }).click();
      await expect(academy.locator('[part~="thanks"]')).toHaveText(copy('academy.thanks'));

      await expect.poll(() => indicatorsOf(realStack, id), { timeout: 15_000 }).toMatchObject({ shown: 0, opened: 0, resolved: 0, unresolved: 0, tickets: 0, academy: { opened: 1, resolved: 1, unresolved: 0 } });
    } finally {
      await agent.knowledgeProductsChangeSettings(realStack.productId, { academyName: null });
    }
  });

  // ADR-0170 §5 on the real API: a path goes from Dojo to the customer, what they complete is kept for the next visit, and who publishes sees who completed it.
  test('leads a customer through a path to its end, remembers it, and tells the editor who completed it @critical', async ({ page, host, realStack }) => {
    const agent = agentOf(realStack);
    const first = await publishArticle(page, realStack, { title: 'Crear una obra', summary: 'Lo primero de todo.', opening: 'Abre **Obras**.' });
    const second = await publishArticle(page, realStack, { title: 'Invitar a tu equipo', summary: 'Quién puede invitar.', opening: 'Abre **Personas**.' });
    const created = await agent.learningPathsCreate({ productId: realStack.productId, title: 'Empezar una obra', description: 'De la obra vacía al equipo dentro.', articleIds: [first, second], certificate: false });
    const open = async () => {
      const query = new URLSearchParams({ customer: host.customer, api: realStack.apiUrl, product: realStack.productId });
      await page.goto(`/harness/academy.html?${query.toString()}`);
      await expect(academy.locator('[part~="topic-button"]').first()).toBeVisible();
    };
    const academy = page.locator('tasuke-academy');
    await open();
    await expect(academy).not.toContainText('Empezar una obra'); // a draft is the editors'

    await agent.learningPathsPublish(created.id, { expectedVersion: created.version });
    await open();
    await expect(academy.locator('[part~="next-step"]')).toContainText(copy('academy.startWith', { path: 'Empezar una obra' }));
    await academy.getByRole('button', { name: copy('academy.pathStart'), exact: true }).click();
    await academy.getByRole('button', { name: copy('academy.completeAndGo') }).click();
    await expect(academy.getByRole('heading', { level: 2, name: 'Invitar a tu equipo' })).toBeFocused();
    await academy.getByRole('button', { name: copy('academy.completeAndGo') }).click();
    await expect(academy.locator('[part~="path-progress"]')).toHaveText(/^Completada el /);

    await open();
    await expect(academy.locator('[part~="finished-paths"]')).toContainText(/Empezar una obra\s+El /);
    await expect
      .poll(async () => {
        const { total, items } = await agent.learningPathsCompletions(created.id);
        return { total, people: items.map(({ contactId, name }) => ({ known: contactId.length > 0, name })) };
      })
      .toEqual({ total: 1, people: [{ known: true, name: 'Cliente de demostración' }] });
    expect(await agent.articlesCompletions(second)).toMatchObject({ total: 1 });
  });

  // ADR-0170 §10 on the real API: whoever their product says that follows the company sees what its people completed, while the product shows it.
  test('shows what the people of the company completed to whoever follows them, while the product wants @critical', async ({ page, host, realStack }) => {
    const agent = agentOf(realStack);
    const article = await publishArticle(page, realStack, { title: 'Firmar un documento', summary: 'Desde la obra.', opening: 'Abre **Documentos**.' });
    const academy = page.locator('tasuke-academy');
    const following = academy.locator('[part~="company-progress"]');
    const open = async (customer: string, name: string, query: Record<string, string> = {}) => {
      await page.goto(`/harness/academy.html?${new URLSearchParams({ customer, name, api: realStack.apiUrl, product: realStack.productId, ...query }).toString()}`);
      await expect(academy.locator('h2').first()).toBeVisible();
    };
    const follow = () => open(`${host.customer}-boss`, 'Marta Jefa', { follows: '1' });
    await open(host.customer, 'Elisa Prado', { 'tasuke-article': article });
    await academy.getByRole('button', { name: copy('academy.complete') }).click();
    await expect(academy.locator('[part~="completed"]')).toBeFocused();
    await follow();
    await expect(academy.locator('[part~="topic-button"]').first()).toBeVisible();
    await expect(following).toHaveCount(0); // nobody turned it on yet

    await agent.knowledgeProductsChangeSettings(realStack.productId, { showsCompanyProgress: true });
    await open(host.customer, 'Elisa Prado');
    await expect(academy.locator('[part~="topic-button"]').first()).toBeVisible();
    await expect(following).toHaveCount(0); // the token does not say that she follows it
    await follow();
    await following.click();
    const people = academy.locator('[part~="person-button"]');
    const elisa = people.filter({ hasText: 'Elisa Prado' });
    await expect(elisa).toContainText('Último avance: ');
    await expect(people.first()).toHaveAttribute('aria-expanded', 'true'); // there is room for both, so the first one is open
    await expect(people.filter({ hasText: 'Marta Jefa' })).toHaveCount(0); // she completed nothing
    await elisa.click();
    await expect(academy.locator('[part~="person-articles"]').getByRole('row').filter({ hasText: 'Firmar un documento' }).getByRole('cell').nth(1)).toHaveText(/^\d{1,2} \p{L}+ \d{4}$/u);
    await expect(academy).not.toContainText('@');

    await academy.getByRole('button', { name: copy('academy.bySubject') }).click();
    const signing = academy.locator('[part~="subject-button"]').filter({ hasText: 'Firmar un documento' });
    await expect(signing).toContainText('Completado por 1 persona');
    await signing.click();
    await expect(academy.locator('[part~="subject-people"] [part~="accomplishment"]')).toHaveText(/^\s*Elisa Prado\s+\d{1,2} [^@]+$/);
    await academy.getByRole('button', { name: copy('academy.byPerson') }).click();
    await elisa.click();
    await expect(academy.locator('[part~="person-articles"]')).toBeVisible();

    await agent.knowledgeProductsChangeSettings(realStack.productId, { showsCompanyProgress: false });
    await people.first().click();
    await expect(academy).toContainText(copy('academy.companyGone'));
    await expect(academy.getByRole('button', { name: copy('common.retry') })).toHaveCount(0);
  });

  // ADR-0170 §6 to §8 on the real API: the exam an editor writes is corrected there, says what to review, completes its article once passed, gives its certificate, whose person makes it public
  // at the address for the customers, and the editor sees who passed it and annuls it.
  test('asks the exam of an article, corrects it, completes the article once it is passed and gives its certificate, public while its person wants @critical', async ({ page, context, host, realStack }) => {
    const agent = agentOf(realStack);
    const article = await publishArticle(page, realStack, { title: 'Cerrar una obra', summary: 'Lo último de todo.', opening: 'Abre **Obras** y elige **Cerrar**.' });
    const [question, closes, erases] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    await agent.examsSave('article', article, {
      expectedVersion: 0,
      enabled: true,
      passMark: 100,
      attemptsPerDay: 2,
      shuffled: true,
      certificate: true,
      questions: [
        {
          id: question,
          kind: 'ONE',
          text: '¿Qué hace «Cerrar» con los documentos de la obra?',
          options: [
            { id: closes, text: 'Los conserva', right: true },
            { id: erases, text: 'Los borra', right: false },
          ],
          answer: null,
          reviewArticleId: null,
        },
      ],
    });
    await agent.knowledgeProductsChangeSettings(realStack.productId, { academyName: 'Academia de prueba' });
    const academy = page.locator('tasuke-academy');
    const answer = async (option: string) => {
      await academy.getByLabel(option, { exact: true }).check();
      await academy.getByRole('button', { name: copy('academy.checkAnswers'), exact: true }).click();
      await expect(academy.locator('[part~="answer"]')).toContainText(option); // looked over before it is sent
      await academy.getByRole('button', { name: copy('academy.sendAnswers'), exact: true }).click();
    };
    const query = new URLSearchParams({ customer: host.customer, api: realStack.apiUrl, product: realStack.productId, 'tasuke-article': article });
    await page.goto(`/harness/academy.html?${query.toString()}`);
    await academy.getByRole('button', { name: copy('academy.takeExam'), exact: true }).click();
    await answer('Los borra');
    await expect(academy.getByRole('heading', { name: copy('academy.oneAway') })).toBeFocused();
    await expect(academy.locator('[part~="missed"]')).toContainText('¿Qué hace «Cerrar» con los documentos de la obra?');
    await academy.getByRole('button', { name: copy('academy.tryAgain'), exact: true }).click();
    await answer('Los conserva');
    await expect(academy.getByRole('heading', { name: copy('academy.examPassed') })).toBeFocused();
    await academy.getByRole('button', { name: copy('academy.seeCertificate'), exact: true }).click();
    await expect(academy.locator('[part~="certificate"]')).toContainText(/Academia de prueba.*Cliente de demostración.*aprobó.*Cerrar una obra.*Versión 1 del examen/s);
    await academy.locator('[part~="back"]').click();
    await academy.locator('[part~="back"]').click();
    await expect(academy.locator('[part~="completed"]')).toContainText(/Aprobado el /);

    expect(await agent.examsPasses('article', article)).toMatchObject({ total: 1, items: [{ name: 'Cliente de demostración' }] });
    expect(await agent.examsRead('article', article)).toMatchObject({ answered: 1, passed: 1, questions: [{ asked: 1, missed: 1 }] }); // people, not attempts
    const { items } = await agent.articlesCompletions(article);
    expect(items).toMatchObject([{ certificate: { annulment: null } }]);

    await agent.knowledgeProductsChangeSettings(realStack.productId, { sharesCertificates: true });
    await academy.getByRole('button', { name: copy('academy.seeCertificate'), exact: true }).click();
    const sharing = academy.getByRole('switch', { name: copy('academy.isShared') });
    await sharing.click();
    const link = new URL(await academy.getByRole('textbox', { name: copy('academy.certificateLink') }).inputValue());
    expect([link.hostname, new URL(realStack.apiUrl).hostname]).toEqual(['127.0.0.1', 'localhost']);
    const visitor = await context.newPage(); // whoever got the link
    const opened = await visitor.goto(link.href);
    expect([opened?.status(), opened?.headers()['x-robots-tag']]).toEqual([200, expect.stringContaining('noindex')]);
    await expect(visitor.getByRole('main')).toContainText(/Es auténtico y sigue vigente.*Lo emitió Academia de prueba\..*Cliente de demostración.*aprobó.*Cerrar una obra.*Versión 1 del examen/s);
    await expect(visitor.getByRole('link', { name: 'Comprueba que es auténtico' })).toHaveAttribute('href', link.href);
    expect((await visitor.goto(new URL('/v1/health', link).href))?.status()).toBe(404); // nothing else is at that address
    await academy.locator('[part~="back"]').click();

    await agent.certificatesAnnul(items[0]?.certificate?.id ?? '', { reason: 'Se publicó con un error.' });
    expect((await visitor.goto(link.href))?.status()).toBe(200);
    await expect(visitor.getByRole('heading', { level: 1 })).toHaveText('Este certificado fue anulado');
    await expect(visitor.getByRole('main')).not.toContainText('Cliente de demostración');
    await academy.getByRole('button', { name: copy('academy.seeCertificate'), exact: true }).click();
    await expect(academy.locator('[part~="annulled"]')).toContainText('anuló este certificado');
    await expect(academy.locator('[part~="certificate"]')).toContainText('Cerrar una obra');
    await expect(academy).not.toContainText('Cliente de demostración');
    await expect(academy).not.toContainText('Se publicó con un error.'); // the reason is the team's
    await sharing.click();
    await expect(academy.getByRole('status').filter({ hasText: copy('academy.nowPrivate') })).toBeFocused();
    expect((await visitor.reload())?.status()).toBe(404);
    await agent.knowledgeProductsChangeSettings(realStack.productId, { academyName: null, sharesCertificates: false });
  });
});
