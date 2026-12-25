import { serveArticles } from './support/articles.ts';
import { copy, expect, test } from './support/fixtures.ts';
import type { WidgetHost } from './support/fixtures.ts';

const phone = { width: 390, height: 844 };

async function openForm({ launcher, panel }: WidgetHost): Promise<void> {
  await launcher.getByRole('button', { name: copy('launcher.open') }).click();
  await panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
  await panel.getByLabel(copy('newTicket.topic')).selectOption({ label: 'Aplicación móvil' });
}

test.describe('the articles offered before a request (ADR-0170 §4)', () => {
  test('come with the topic, open over the form, and «No, continuar» goes back to it as it was @critical', async ({ host }) => {
    await host.page.setViewportSize(phone);
    const asked = await serveArticles(host.page);
    await host.open();
    await openForm(host);
    const { launcher, panel } = host;
    const list = panel.locator('[part~="articles"]');
    await expect(list.getByRole('button')).toHaveCount(2);
    const message = panel.getByLabel(copy('newTicket.message'));
    await message.fill('Desde ayer me pide iniciar sesión de nuevo');
    await expect(list.getByRole('button')).toHaveCount(3);
    expect(asked).toEqual([expect.not.objectContaining({ text: expect.anything() }), expect.objectContaining({ text: 'Desde ayer me pide iniciar sesión de nuevo' })]);
    await expect(message).toBeFocused();
    await expect(panel.getByRole('button', { name: copy('newTicket.submit') })).toBeInViewport();

    await list.getByRole('button', { name: /Recuperar el acceso/ }).click();
    await expect(launcher.locator('#launcher-title')).toHaveText(copy('articles.view'));
    const heading = panel.getByRole('heading', { name: 'Recuperar el acceso a la aplicación' });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    await expect(panel.locator('form')).toBeHidden();
    await expect(panel.getByRole('img', { name: 'La pantalla de Perfil' })).toBeVisible();
    // A table wider than the panel moves inside its own frame: nothing else scrolls sideways.
    const table = panel.locator('[part~="article-table"]');
    expect(await table.evaluate((frame) => frame.scrollWidth > frame.clientWidth)).toBe(true);
    expect(await launcher.locator('[part~="panel-body"]').evaluate((body) => body.scrollWidth <= body.clientWidth)).toBe(true);

    await panel.getByRole('button', { name: copy('articles.no') }).click();
    await expect(list.getByRole('button', { name: /Recuperar el acceso/ })).toBeFocused();
    await expect(message).toHaveValue('Desde ayer me pide iniciar sesión de nuevo');
    await expect(launcher.locator('#launcher-title')).toHaveText(copy('newTicket.title'));
  });

  test('«Sí» closes the form without sending anything', async ({ host }) => {
    await serveArticles(host.page);
    const sent: string[] = [];
    host.page.on('request', (request) => request.method() === 'POST' && new URL(request.url()).pathname === '/v1/tickets' && sent.push(request.url()));
    await host.open();
    await openForm(host);
    const { panel, launcher } = host;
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

  test('do not move the message while it is being written', async ({ host }) => {
    await host.page.setViewportSize({ width: 390, height: 640 });
    await serveArticles(host.page);
    await host.open();
    await openForm(host);
    const { panel } = host;
    await expect(panel.locator('[part~="article-button"]')).toHaveCount(2);
    const message = panel.getByLabel(copy('newTicket.message'));
    await message.click();
    await message.evaluate((field) => field.scrollIntoView({ block: 'center' }));
    const before = await message.boundingBox();
    await message.pressSequentially('Me pide iniciar');
    await expect(panel.locator('[part~="article-button"]')).toHaveCount(3);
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
});
