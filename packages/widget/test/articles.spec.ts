import { ENGLISH, MOVING_PICTURE, serveArticles } from './support/articles.ts';
import { copy, expect, test } from './support/fixtures.ts';
import type { WidgetHost } from './support/fixtures.ts';

const phone = { width: 390, height: 844 };

async function openForm({ launcher, panel }: WidgetHost): Promise<void> {
  await launcher.getByRole('button', { name: copy('launcher.open') }).click();
  await panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
  await panel.getByLabel(copy('newTicket.topic')).selectOption({ label: 'Aplicación móvil' });
}

test.describe('the articles offered before a request (ADR-0170 §4)', () => {
  test('wait closed over «Enviar», open there, and one opens over the form, which «No, continuar» goes back to as it was @critical', async ({ host }) => {
    await host.page.setViewportSize(phone);
    const asked = await serveArticles(host.page);
    const counted: string[] = [];
    host.page.on('request', (request) => request.url().endsWith('/article-suggestions/shown') && counted.push(request.url()));
    await host.open();
    await openForm(host);
    const { launcher, panel } = host;
    const toggle = panel.locator('[part~="articles-toggle"]');
    const submit = panel.getByRole('button', { name: copy('newTicket.submit') });
    await expect(toggle).toHaveText(copy('articles.foundMany', { count: '2' }));
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(panel.locator('[part~="article-button"]')).toHaveCount(0);
    expect((await toggle.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    const message = panel.getByLabel(copy('newTicket.message'));
    await message.fill('Desde ayer me pide iniciar sesión de nuevo');
    await expect(toggle).toHaveText(copy('articles.foundMany', { count: '3' }));
    expect(asked).toEqual([expect.not.objectContaining({ text: expect.anything() }), expect.objectContaining({ text: 'Desde ayer me pide iniciar sesión de nuevo' })]);
    await expect(message).toBeFocused();
    expect(counted).toEqual([]);

    await toggle.click();
    const list = panel.locator('[part~="articles"]');
    await expect(list.locator('[part~="article-button"]')).toHaveCount(3);
    await expect.poll(() => counted.length).toBe(1);
    await expect(list.locator('.article-summary').first()).toBeHidden();
    await expect(submit).toBeInViewport({ ratio: 1 });
    const [row, article, button] = [await toggle.boundingBox(), await list.locator('[part~="article-button"]').first().boundingBox(), await submit.boundingBox()];
    expect(article?.height).toBeGreaterThanOrEqual(44);
    expect(row?.y ?? 0).toBeLessThan(article?.y ?? 0);
    expect(article?.y ?? 0).toBeLessThan(button?.y ?? 0);

    await list.getByRole('button', { name: /Recuperar el acceso/ }).click();
    await expect(launcher.locator('#launcher-title')).toHaveText(copy('newTicket.title')); // the request is still what the panel is about
    const heading = panel.getByRole('heading', { name: 'Recuperar el acceso a la aplicación' });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    await expect(panel.locator('form')).toBeHidden();
    await expect(panel.locator('[part~="article-back"]')).toContainText(copy('articles.stillHereWith', { text: 'Desde ayer me pide iniciar sesión de nuevo' }));
    await expect(panel.locator('[part~="article-back"]')).toBeInViewport();
    await expect(panel.getByRole('img', { name: 'La pantalla de Perfil' })).toBeVisible();
    // The question stays in sight, its answers side by side, and the end of the article is never left behind it.
    const [yes, no] = [panel.getByRole('button', { name: copy('articles.yes'), exact: true }), panel.getByRole('button', { name: copy('articles.no') })];
    await expect(yes).toBeInViewport({ ratio: 1 });
    expect((await yes.boundingBox())?.y).toBe((await no.boundingBox())?.y);
    const body = launcher.locator('[part~="panel-body"]');
    await body.evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
    const end = await panel.locator('[part~="article-body"] > :last-child').boundingBox();
    const question = await panel.locator('[part~="article-question"]').boundingBox();
    expect((end?.y ?? 0) + (end?.height ?? 0)).toBeLessThanOrEqual(question?.y ?? 0);
    expect(await body.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    // A table is read by row where there is little width: nothing of it scrolls sideways, and it is still a table.
    const table = panel.locator('[part~="article-table"]');
    expect(await table.evaluate((frame) => frame.scrollWidth <= frame.clientWidth)).toBe(true);
    await expect(panel.getByRole('table')).toHaveCount(1);
    await expect(panel.getByRole('columnheader')).not.toHaveCount(0);
    const cells = panel.getByRole('row').nth(1).getByRole('cell');
    expect((await cells.nth(1).boundingBox())?.y ?? 0).toBeGreaterThan((await cells.nth(0).boundingBox())?.y ?? 0);

    await no.click();
    await expect(list.getByRole('button', { name: /Recuperar el acceso/ })).toBeFocused();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(message).toHaveValue('Desde ayer me pide iniciar sesión de nuevo');
    await expect(launcher.locator('#launcher-title')).toHaveText(copy('newTicket.title'));
  });

  test('keep the form in room when the list is open in a short panel, which scrolls inside', async ({ host }) => {
    await host.page.setViewportSize({ width: 390, height: 400 });
    await serveArticles(host.page);
    await host.open();
    await openForm(host);
    const { panel, launcher } = host;
    await panel.getByLabel(copy('newTicket.message')).fill('Desde ayer me pide iniciar sesión de nuevo');
    await panel.locator('[part~="articles-toggle"]').click();
    await expect(panel.locator('[part~="article-button"]')).toHaveCount(3);
    const list = panel.locator('.suggested-list');
    const bodyHeight = await launcher.locator('[part~="panel-body"]').evaluate((element) => element.clientHeight);
    expect((await list.boundingBox())?.height ?? 0).toBeLessThanOrEqual(0.4 * 400 + 1);
    expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
    expect((await panel.locator('[part~="foot"]').boundingBox())?.height ?? 0).toBeLessThan(bodyHeight);
  });

  test('«Sí» closes the form without sending anything', async ({ host }) => {
    await serveArticles(host.page);
    const sent: string[] = [];
    host.page.on('request', (request) => request.method() === 'POST' && new URL(request.url()).pathname === '/v1/tickets' && sent.push(request.url()));
    await host.open();
    await openForm(host);
    const { panel, launcher } = host;
    await panel.locator('[part~="articles-toggle"]').click();
    await panel.locator('[part~="article-button"]').first().click();
    await panel.getByRole('button', { name: copy('articles.yes'), exact: true }).click();
    await expect(panel.getByRole('heading', { name: copy('articles.resolvedTitle') })).toBeFocused();
    await panel.getByRole('button', { name: copy('newTicket.sent.home') }).click();
    await expect(launcher.locator('#launcher-title')).toHaveText(copy('launcher.title'));
    expect(sent).toEqual([]);
  });

  test('wait while the request is being sent: one pressed then opens nothing, and the confirmation keeps its way back', async ({ host }) => {
    await serveArticles(host.page);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await host.page.route('**/v1/tickets', async (route) => {
      await held;
      await route.continue();
    });
    await host.open();
    await openForm(host);
    const { panel, launcher } = host;
    const article = panel.locator('[part~="article-button"]').first();
    await panel.getByLabel(copy('newTicket.message')).fill('Desde ayer me pide iniciar sesión de nuevo');
    await panel.locator('[part~="articles-toggle"]').click();
    await expect(article).toBeEnabled();
    await panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    await expect(article).toBeDisabled();
    await article.click({ force: true });
    await expect(panel.locator('form')).toBeVisible();
    await expect(launcher.locator('#launcher-title')).toHaveText(copy('newTicket.title'));
    release();
    await expect(launcher.locator('#launcher-title')).toHaveText(copy('launcher.sentTitle'));
    await launcher.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
    await expect(launcher.locator('#launcher-title')).toHaveText(copy('launcher.title'));
  });

  test('do not move the form nor the focus when they arrive and change', async ({ host }) => {
    await host.page.setViewportSize({ width: 390, height: 640 });
    await serveArticles(host.page);
    await host.open();
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await host.panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
    const { panel } = host;
    const message = panel.getByLabel(copy('newTicket.message'));
    await message.click();
    await message.evaluate((field) => field.scrollIntoView({ block: 'center' }));
    const before = await message.boundingBox();
    await message.pressSequentially('Me pide iniciar');
    await expect(panel.locator('[part~="articles-toggle"]')).toHaveText(copy('articles.foundMany', { count: '3' }));
    await expect(message).toBeFocused();
    const after = await message.boundingBox();
    expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThanOrEqual(1);
  });

  for (const zoom of ['100%', '200%']) {
    test(`320 px wide, text at ${zoom}: the articles and one of them reflow without scrolling sideways`, async ({ host }) => {
      await host.page.setViewportSize({ width: 320, height: 640 });
      await serveArticles(host.page);
      await host.open();
      await host.page.evaluate((size) => (document.documentElement.style.fontSize = size), zoom);
      await openForm(host);
      const { panel, launcher } = host;
      const fits = () => launcher.locator('[part~="panel-body"]').evaluate((body) => body.scrollWidth <= body.clientWidth);
      await panel.locator('[part~="articles-toggle"]').click();
      await expect(panel.locator('[part~="article-button"]')).toHaveCount(2);
      expect(await fits()).toBe(true);
      await panel.locator('[part~="article-button"]').first().click();
      await expect(panel.getByRole('button', { name: copy('articles.no') })).toBeVisible();
      await expect(panel.locator('[part~="inline-image"]')).toBeVisible();
      expect(await fits()).toBe(true);
      // The words of a table are never cut to fit: «Administrador» is on one line.
      const cell = panel.getByRole('cell', { name: 'Administrador' });
      expect(await cell.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      const lines = await cell.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return new Set(Array.from(range.getClientRects()).map((rect) => Math.round(rect.top))).size;
      });
      expect(lines).toBe(1);
    });
  }

  test('asks for nothing while the product does not offer them', async ({ host }) => {
    const asked: string[] = [];
    host.page.on('request', (request) => request.url().includes('/v1/me/article') && asked.push(request.url()));
    await host.open();
    await openForm(host);
    const { panel } = host;
    await panel.getByLabel(copy('newTicket.message')).fill('Desde ayer me pide iniciar sesión de nuevo');
    await host.page.waitForTimeout(900); // longer than the pause that would ask
    expect(asked).toEqual([]);
    await expect(panel.locator('[part~="articles"]')).toHaveCount(0);
  });

  test('an image that moves is paused at its first frame without moving the words, and is still for whoever asked for less motion (ADR-0179 §9)', async ({ host }) => {
    await host.page.setViewportSize(phone);
    await serveArticles(host.page);
    await host.page.route('**/v1/me/articles/*/images/*', (route) => route.fulfill({ status: 200, contentType: 'image/webp', body: MOVING_PICTURE }));
    await host.page.emulateMedia({ reducedMotion: 'reduce' });
    await host.open();
    await openForm(host);
    const { panel } = host;
    await panel.locator('[part~="articles-toggle"]').click();
    await panel.locator('[part~="article-button"]').first().click();
    const [play, pause] = [panel.getByRole('button', { name: 'Reproducir la imagen' }), panel.getByRole('button', { name: 'Pausar la imagen' })];
    const words = panel.locator('[part~="article-table"]').first();
    await expect(play).toBeVisible();
    await expect(panel.getByRole('img', { name: 'La pantalla de Perfil' })).toHaveCount(1); // the one that moves is out of sight, and out of what a screen reader says
    const place = await words.evaluate((element) => (element as HTMLElement).offsetTop);
    await play.click();
    await expect(pause).toBeFocused();
    expect((await pause.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    expect(await words.evaluate((element) => (element as HTMLElement).offsetTop)).toBe(place);
    await host.page.keyboard.press('Enter');
    await expect(play).toBeFocused();
    expect(await words.evaluate((element) => (element as HTMLElement).offsetTop)).toBe(place);
  });

  test('changes the language of the open article from its selector, in place, and keeps the choice (ADR-0172)', async ({ host }) => {
    await host.page.setViewportSize(phone);
    await serveArticles(host.page);
    await host.open();
    await openForm(host);
    const { panel, launcher } = host;
    await panel.locator('[part~="articles-toggle"]').click();
    await panel.locator('[part~="article-button"]').first().click();
    const selector = panel.locator('[part~="article-language-current"]');
    await expect(selector).toContainText('Español');
    await selector.click();
    const english = panel.getByRole('button', { name: 'English' });
    await expect(panel.getByRole('button', { name: 'Español', exact: true })).toHaveAttribute('aria-pressed', 'true');
    for (const target of [selector, english]) expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await host.page.keyboard.press('Escape'); // folds the list, not the panel
    await expect(english).toHaveCount(0);
    await expect(selector).toBeFocused();
    await selector.click();
    await english.click();
    await expect(panel.getByRole('heading', { level: 2, name: ENGLISH.title })).toBeVisible();
    await expect(selector).toContainText('English');
    await expect(selector).toBeFocused();
    expect(await launcher.evaluate(() => localStorage.getItem('tasuke.widget.article-language:' + document.querySelector('tasuke-launcher')?.getAttribute('product-key')))).toBe('en');
  });
});
