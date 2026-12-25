import { DEMO_ACADEMY, DEMO_ARTICLES, DEMO_PATHS } from '../dev/demo-articles.ts';
import { expectNoSidewaysScroll, goTo, newcomer, openAcademy, part, phone, searchField, smallTargets, titled } from './support/academy.ts';
import { copy, expect, test } from './support/fixtures.ts';
import type { Locator, Page } from '@playwright/test';

const idOf = (title: string) => DEMO_ARTICLES.find((article) => article.title === title)?.id;
const RECOVER = idOf('Recuperar el acceso a la aplicación');
const INVOICE = idOf('Descargar una factura');
const [FIRST_STEPS, BUDGETS] = DEMO_PATHS.map(({ title }) => title) as [string, string];

const row = (academy: Locator, title: string | RegExp) => part(academy, 'article-button').filter({ hasText: title });
const path = (academy: Locator, title: string) => part(academy, 'path-button').filter({ hasText: title });
const HOME = copy('academy.homeTitle');
const events = (page: Page) => page.evaluate(() => (window as unknown as { __events: Array<{ type: string; detail: unknown }> }).__events);

test.describe('<tasuke-academy> (ADR-0170 §8)', () => {
  test('goes from a topic to an article and back with the keyboard, focus and all @critical', async ({ page }) => {
    await page.setViewportSize(phone);
    const academy = await openAcademy(page);
    await expect(titled(academy, HOME)).toBeVisible();
    await expect(part(academy, 'topic-button')).toHaveText([/^\s*Aplicación móvil\s+7 artículos/, /^\s*Facturación\s+2 artículos/, /^\s*Presupuestos\s+2 artículos/, /^\s*Otros artículos\s+1 artículo/]);
    await expect(academy.getByText(copy('academy.note')).filter({ visible: true })).toHaveCount(1); // the menu, folded, has it too

    await part(academy, 'topic-button').first().focus();
    await page.keyboard.press('Enter');
    await expect(titled(academy, 'Aplicación móvil')).toBeFocused();
    await expect(academy.getByRole('heading', { level: 3 })).toHaveText([copy('academy.general'), 'Problema de inicio de sesión', 'Subir archivos']);
    await expect(part(academy, 'article-button')).toHaveCount(7);

    await row(academy, 'Recuperar el acceso').focus();
    await page.keyboard.press('Enter');
    const title = academy.getByRole('heading', { level: 2, name: 'Recuperar el acceso a la aplicación' });
    await expect(title).toBeFocused();
    await expect(title).toBeInViewport();
    // The way back is in sight too, above the title, and who sees what is opened.
    await expect(academy.locator('[part~="back"]')).toBeInViewport({ ratio: 1 });
    await expect(academy.getByText(copy('academy.note'))).toBeInViewport({ ratio: 1 });
    await expect(academy.getByRole('img', { name: 'La pantalla de Perfil' })).toBeVisible();

    await academy.getByRole('button', { name: copy('academy.yes'), exact: true }).click();
    await expect(academy.getByRole('button', { name: copy('academy.yes'), exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(academy.locator('[part~="thanks"]')).toHaveText(copy('academy.thanks'));

    await academy.getByRole('button', { name: copy('academy.backTo', { place: 'Aplicación móvil' }) }).click();
    await expect(row(academy, 'Recuperar el acceso')).toBeFocused();
    expect(await events(page)).toEqual([
      { type: 'tasuke:article-opened', detail: { articleId: RECOVER } },
      { type: 'tasuke:article-closed', detail: { articleId: RECOVER } },
    ]);
  });

  test('on a phone the menu is folded over the page, opens in its place and leads from a page to another with the keyboard @critical', async ({ page }) => {
    await page.setViewportSize(phone);
    const academy = await openAcademy(page);
    const [button, menu] = [part(academy, 'menu-button'), academy.getByRole('navigation', { name: DEMO_ACADEMY })];
    await expect(button).toHaveAccessibleName(`${copy('academy.menu')}: ${copy('academy.home')}`);
    await expect(menu).toBeHidden();
    await button.press('Enter');
    await expect(menu).toBeVisible();
    await expect(part(academy, 'menu-item').first()).toHaveAttribute('aria-current', 'page');
    await expect(academy.getByText(copy('academy.note')).filter({ visible: true })).toHaveCount(1);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(part(academy, 'menu-item').first()).toBeFocused(); // after the button of the search
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(button).toBeFocused();
    await button.press('Enter');
    await part(academy, 'menu-item').filter({ hasText: 'Facturación' }).press('Enter');
    await expect(titled(academy, 'Facturación')).toBeFocused();
    await expect(titled(academy, 'Facturación')).toBeInViewport();
    await expect(menu).toBeHidden();
    await expect(button).toHaveAccessibleName(`${copy('academy.menu')}: Facturación`);
  });

  test('beside the page the menu stays while the customer goes from a topic to another, under the header of the product @critical', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 640 });
    const academy = await openAcademy(page);
    const menu = academy.getByRole('navigation', { name: DEMO_ACADEMY });
    await expect(part(academy, 'menu-bar')).toBeHidden();
    await expect(menu).toBeVisible();
    await expect(academy.getByRole('searchbox')).toBeVisible();
    await goTo(academy, 'Aplicación móvil');
    await academy.evaluate((element) => {
      element.style.setProperty('--tasuke-academy-top', '56px');
      element.shadowRoot?.querySelector<HTMLElement>('.page')?.style.setProperty('min-height', '120rem'); // as a topic with many articles
    });
    await page.evaluate(() => scrollTo(0, 600));
    expect(Math.round((await part(academy, 'menu').boundingBox())?.y ?? 0)).toBeGreaterThanOrEqual(56);
    await expect(part(academy, 'menu-name')).toBeInViewport({ ratio: 1 });
    await expect(part(academy, 'menu').locator('[part~="note"]')).toBeInViewport({ ratio: 1 });
    await goTo(academy, 'Presupuestos');
    await expect(part(academy, 'menu-item').and(academy.locator('[aria-current="page"]'))).toHaveText(/^\s*Presupuestos\s+2/);
    await expect(part(academy, 'article-button')).toHaveCount(2);
  });

  test('the menu goes by the room of the academy, not by that of the window', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const academy = await openAcademy(page);
    await expect(part(academy, 'menu-bar')).toBeHidden();
    await academy.evaluate((element) => (element.style.width = '44rem'));
    await expect(part(academy, 'menu-bar')).toBeVisible();
    await expect(part(academy, 'menu')).toBeHidden();
    await expect(academy.getByRole('searchbox')).toBeHidden();
  });

  // ADR-0170 §5 and §10.
  test('goes through a path to its end with the keyboard alone, and keeps what was completed for the next visit @critical', async ({ page }) => {
    await page.setViewportSize(phone);
    const customer = newcomer();
    const academy = await openAcademy(page, '', customer);
    await goTo(academy, copy('academy.paths'));
    await expect(path(academy, BUDGETS)).toContainText(copy('academy.manyArticles', { count: '2' }));
    await path(academy, BUDGETS).press('Enter');
    await expect(academy.getByRole('heading', { level: 2, name: BUDGETS })).toBeFocused();
    await expect(academy.getByRole('listitem')).toHaveCount(2);

    await academy.getByRole('button', { name: copy('academy.pathStart'), exact: true }).press('Enter');
    await expect(academy.getByRole('heading', { level: 2, name: 'Crear un presupuesto desde una plantilla' })).toBeFocused();
    const complete = academy.getByRole('button', { name: copy('academy.complete') });
    const completed = academy.locator('[part~="completed"]');
    await expect(complete).toHaveAccessibleDescription(copy('academy.completeNote')); // said before anything is kept
    await expect(academy.locator('[part~="next"]')).toBeVisible(); // the order guides, it does not block
    await complete.press('Enter');
    await expect(completed).toHaveText(/^Completado el \d{1,2} [a-z]{3} \d{4}\.$/);
    await expect(completed).toBeFocused();
    await expect(complete).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(academy.getByRole('button', { name: /^Siguiente: Exportar un presupuesto/ })).toBeFocused();
    await page.keyboard.press('Enter');

    const last = academy.getByRole('heading', { level: 2, name: /^Exportar un presupuesto/ });
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport();
    await complete.press('Enter');
    await expect(academy.locator('[part~="path-done"]')).toHaveText(copy('academy.pathDone', { path: BUDGETS }));
    await expect(completed).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(academy.getByRole('button', { name: copy('academy.seePathCertificate') })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(academy.locator('[part~="to-path"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(row(academy, 'Exportar un presupuesto')).toBeFocused();
    await expect(academy.locator('[part~="path-progress"]')).toHaveText(/^Completada el /);
    await expect(academy.locator('[part~="path-continue"]')).toHaveCount(0);

    await openAcademy(page, '', customer);
    await expect(part(academy, 'finished-paths')).toContainText(BUDGETS);
    await expect(part(academy, 'next-step')).toContainText(copy('academy.startWith', { path: FIRST_STEPS }));
    await goTo(academy, 'Presupuestos');
    await expect(row(academy, 'Crear un presupuesto')).toContainText(copy('academy.completed'));
  });

  test('completing an article counts in its path, wherever it was opened from', async ({ page }) => {
    const academy = await openAcademy(page, '', newcomer());
    await expect(part(academy, 'next-step')).toContainText(copy('academy.startWith', { path: FIRST_STEPS }));
    await academy.getByRole('searchbox').fill('sin señal');
    await row(academy, 'Trabajar sin conexión').click();
    await expect(academy.locator('[part~="next"], [part~="path-done"]')).toHaveCount(0);
    await academy.getByRole('button', { name: copy('academy.complete') }).click();
    await expect(academy.locator('[part~="completed"]')).toBeFocused();
    await academy.getByRole('button', { name: copy('academy.backToResults') }).click();
    await expect(row(academy, 'Trabajar sin conexión')).toContainText(copy('academy.completed'));
    await part(academy, 'clear-search').click();
    await expect(academy.getByRole('searchbox')).toBeFocused();
    await expect(part(academy, 'next-step')).toContainText(copy('academy.goOnWith', { path: FIRST_STEPS }));
    await expect(part(academy, 'step').filter({ hasText: copy('academy.completed') })).toHaveText(/Trabajar sin conexión/);
    await academy.getByRole('button', { name: copy('academy.pathContinue'), exact: true }).click();
    await expect(titled(academy, 'Instalar la aplicación en tu teléfono')).toBeFocused();
    await academy.getByRole('button', { name: copy('academy.backTo', { place: FIRST_STEPS }) }).click();
    await expect(part(academy, 'path-progress')).toContainText(copy('academy.pathProgress', { done: '1', count: '4' }));
  });

  test('searches while the customer writes, and tells their words to nobody but the search', async ({ page }) => {
    const seen: string[] = [];
    page.on('request', (request) => seen.push(`${request.url()} ${new URL(request.url()).pathname === '/v1/me/article-search' ? '' : (request.postData() ?? '')}`));
    const academy = await openAcademy(page);
    const field = academy.getByRole('searchbox', { name: copy('academy.search') });
    await field.pressSequentially('correo', { delay: 30 });
    await expect(academy.getByRole('status')).toHaveText(copy('academy.foundMany', { count: '2', words: 'correo' }));
    await expect(titled(academy, copy('academy.foundMany', { count: '2', words: 'correo' }))).toBeVisible();
    await expect(row(academy, 'Usuario no encontrado').locator('strong')).toHaveText('correo');
    await expect(part(academy, 'topics')).toHaveCount(0);
    await expect(field).toBeFocused();
    expect(seen.filter((request) => request.includes('/v1/me/article-search'))).toHaveLength(1);

    await row(academy, 'Usuario no encontrado').click();
    await academy.getByRole('button', { name: copy('academy.backToResults') }).click();
    await expect(field).toHaveValue('correo');
    await expect(row(academy, 'Usuario no encontrado')).toBeFocused();

    await field.fill('');
    await expect(part(academy, 'topic-button')).toHaveCount(4);
    await field.fill('grúa torre');
    await expect(academy.getByText(copy('academy.noneText'))).toBeVisible();
    expect([...seen, page.url(), await academy.evaluate((element) => element.outerHTML), JSON.stringify(await events(page))].join('\n')).not.toMatch(/correo|gr(ú|%C3%BA)a/i);
  });

  test('opens the article a link names, and the buttons of the browser go through the ones read', async ({ page }) => {
    await page.setViewportSize(phone);
    await page.goto(`/demo/academy.html?customer=reader&tasuke-article=${RECOVER}`);
    const academy = page.locator('tasuke-academy');
    await expect(academy.getByRole('heading', { level: 2, name: 'Recuperar el acceso a la aplicación' })).toBeVisible();
    await expect(academy.getByText(copy('academy.note'))).toBeInViewport({ ratio: 1 }); // nothing before the article said it (§10)
    await academy.locator('[part~="back"]').click();
    await expect(titled(academy, HOME)).toBeFocused();
    expect(page.url()).not.toContain('tasuke-article');
    await goTo(academy, 'Facturación');
    await row(academy, 'Descargar una factura').click();
    await expect(page).toHaveURL(new RegExp(`tasuke-article=${INVOICE}`));
    await page.goBack();
    await expect(titled(academy, 'Facturación')).toBeVisible();
    await page.goBack();
    await expect(academy.getByRole('heading', { level: 2, name: 'Recuperar el acceso a la aplicación' })).toBeVisible();
    await page.goForward();
    await expect(titled(academy, 'Facturación')).toBeVisible();
  });

  test('a link to an article that is gone says so and leads to the rest', async ({ page }) => {
    await page.goto('/harness/academy.html?customer=reader&article-id=0198f0c1-7b2e-7c3a-9d41-00000000ffff');
    const academy = page.locator('tasuke-academy');
    await expect(academy.getByRole('alert')).toContainText(copy('errors.ARTICLE_NOT_FOUND'));
    await academy.locator('[part~="back"]').click();
    await expect(titled(academy, HOME)).toBeVisible();
  });

  test('lives with the widget on a page: each file defines its own elements, and the font is added once', async ({ page }) => {
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(error.message));
    page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
    const academy = await openAcademy(page, '&widget=1');
    const launcher = page.locator('tasuke-launcher');
    await goTo(academy, 'Facturación');
    await row(academy, 'Descargar una factura').click();
    await expect(academy.getByRole('heading', { level: 2, name: 'Descargar una factura' })).toBeVisible();
    await launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(launcher.locator('#launcher-title')).toHaveText(copy('launcher.title')); // the panel is not about that article
    await page.keyboard.press('Escape');
    await expect(launcher.locator('[part~="panel"]')).toBeHidden();
    await expect(academy.getByRole('heading', { level: 2, name: 'Descargar una factura' })).toBeVisible();
    expect(await page.evaluate(() => [...document.fonts].filter((face) => face.family.includes('Tasuke Sans')).length)).toBe(1);
    expect(problems).toEqual([]);
  });

  test('the academy of a group goes by its aliases', async ({ page }) => {
    const academy = await openAcademy(page, '&group=1');
    await expect(academy.getByRole('navigation', { name: copy('academy.title') })).toBeVisible();
    await expect(part(academy, 'topic-button')).toHaveText([/^\s*Facturas/, /^\s*App de obra/]);
  });

  for (const zoom of ['100%', '200%']) {
    test(`320 px wide, text at ${zoom}: every view reflows without scrolling sideways`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      const academy = await openAcademy(page, '', newcomer());
      await page.evaluate((size) => (document.documentElement.style.fontSize = size), zoom);
      await expect(part(academy, 'steps')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await part(academy, 'menu-button').click();
      await expect(part(academy, 'menu')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await (await searchField(academy)).fill('correo');
      await expect(academy.locator('[part~="results"]')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await goTo(academy, 'Aplicación móvil');
      await expect(academy.locator('[part~="topic"]')).toHaveCount(3);
      await expectNoSidewaysScroll(page);
      await goTo(academy, copy('academy.paths'));
      await path(academy, FIRST_STEPS).click();
      await row(academy, 'Recuperar el acceso').click();
      await expect(academy.locator('[part~="inline-image"]')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await academy.getByRole('button', { name: copy('academy.complete') }).click();
      await expect(academy.locator('[part~="completed"]')).toBeFocused();
      await expectNoSidewaysScroll(page);
      await academy.locator('[part~="back"]').click();
      await expect(academy.locator('[part~="path-progress"] progress')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await academy.locator('[part~="back"]').click();
      await expect(path(academy, FIRST_STEPS).locator('progress')).toBeVisible();
      await expectNoSidewaysScroll(page);
    });
  }

  test('everything to press is at least 44 px tall', async ({ page }) => {
    await page.setViewportSize(phone);
    const academy = await openAcademy(page);
    expect(await smallTargets(academy)).toEqual([]);
    await part(academy, 'menu-button').click();
    expect(await smallTargets(academy)).toEqual([]);
    await (await searchField(academy)).fill('correo');
    await expect(part(academy, 'results')).toBeVisible();
    expect(await smallTargets(academy)).toEqual([]);
    await goTo(academy, 'Aplicación móvil');
    await expect(part(academy, 'topic')).toHaveCount(3);
    expect(await smallTargets(academy)).toEqual([]);
    await goTo(academy, copy('academy.paths'));
    await path(academy, FIRST_STEPS).click();
    await expect(academy.locator('[part~="path-continue"]')).toBeVisible();
    expect(await smallTargets(academy)).toEqual([]);
    await row(academy, 'Recuperar el acceso').click();
    await expect(academy.locator('[part~="complete"]')).toBeVisible();
    await expect(academy.locator('[part~="next"]')).toBeVisible();
    expect(await smallTargets(academy)).toEqual([]);
  });
});
