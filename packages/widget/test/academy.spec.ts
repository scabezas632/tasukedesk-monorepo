import { DEMO_ACADEMY, DEMO_ARTICLES, DEMO_COURSES } from '../dev/demo-articles.ts';
import { expectNoSidewaysScroll, goTo, newcomer, openAcademy, part, phone, searchField, smallTargets, titled } from './support/academy.ts';
import { copy, expect, test } from './support/fixtures.ts';
import type { Locator, Page, Route } from '@playwright/test';

const idOf = (title: string) => DEMO_ARTICLES.find((article) => article.title === title)?.id;
const RECOVER = idOf('Recuperar el acceso a la aplicación');
const INVOICE = idOf('Descargar una factura');
const [FIRST_STEPS, BUDGETS] = DEMO_COURSES.map(({ title }) => title) as [string, string];

const row = (academy: Locator, title: string | RegExp) => part(academy, 'article-button').filter({ hasText: title });
const course = (academy: Locator, title: string) => part(academy, 'course-button').filter({ hasText: title });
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

    await academy.getByRole('button', { name: 'Aplicación móvil', exact: true }).click(); // the crumb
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
  test('goes through a course to its end with the keyboard alone, and keeps what was completed for the next visit @critical', async ({ page }) => {
    await page.setViewportSize(phone);
    const customer = newcomer();
    const academy = await openAcademy(page, '', customer);
    await goTo(academy, copy('academy.courses'));
    await expect(course(academy, BUDGETS)).toContainText(copy('academy.manyArticles', { count: '2' }));
    await course(academy, BUDGETS).press('Enter');
    await expect(academy.getByRole('heading', { level: 2, name: BUDGETS })).toBeFocused();
    await expect(part(academy, 'course-articles').getByRole('listitem')).toHaveCount(3); // its two articles and its certificate

    await academy.getByRole('button', { name: copy('academy.courseStart'), exact: true }).press('Enter');
    await expect(academy.getByRole('heading', { level: 2, name: 'Crear un presupuesto desde una plantilla' })).toBeFocused();
    const complete = academy.getByRole('button', { name: copy('academy.completeAndGo') });
    await expect(complete).toHaveAccessibleDescription(copy('academy.completeNote')); // said before anything is kept
    await complete.press('Enter');

    const last = academy.getByRole('heading', { level: 2, name: /^Exportar un presupuesto/ });
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport();
    await complete.press('Enter');
    await expect(titled(academy, BUDGETS)).toBeVisible();
    await expect(row(academy, 'Exportar un presupuesto')).toBeFocused(); // the way back from the last one read
    await expect(part(academy, 'course-progress')).toHaveText(/^Completado el /);
    await expect(part(academy, 'course-continue')).toHaveCount(0);

    await openAcademy(page, '', customer);
    await expect(part(academy, 'finished-courses')).toContainText(BUDGETS);
    await expect(part(academy, 'next-step')).toContainText(copy('academy.startWith', { course: FIRST_STEPS }));
    await goTo(academy, 'Presupuestos');
    await expect(row(academy, 'Crear un presupuesto')).toContainText(copy('academy.completed'));
  });

  test('completing an article counts in its course, wherever it was opened from', async ({ page }) => {
    const academy = await openAcademy(page, '', newcomer());
    await expect(part(academy, 'next-step')).toContainText(copy('academy.startWith', { course: FIRST_STEPS }));
    await academy.getByRole('searchbox').fill('sin señal');
    await row(academy, 'Trabajar sin conexión').click();
    await expect(part(academy, 'read-bar')).toHaveCount(0);
    await academy.getByRole('button', { name: copy('academy.complete') }).click();
    await expect(part(academy, 'completed')).toBeFocused();
    await academy.getByRole('button', { name: copy('academy.results'), exact: true }).click();
    await expect(row(academy, 'Trabajar sin conexión')).toContainText(copy('academy.completed'));
    await part(academy, 'clear-search').click();
    await expect(academy.getByRole('searchbox')).toBeFocused();
    await expect(part(academy, 'next-step')).toContainText(copy('academy.goOnWith', { course: FIRST_STEPS }));
    await expect(part(academy, 'step').filter({ hasText: copy('academy.completed') })).toHaveText(/Trabajar sin conexión/);
    await academy.getByRole('button', { name: copy('academy.courseContinue'), exact: true }).click();
    await expect(titled(academy, 'Instalar la aplicación en tu teléfono')).toBeFocused();
    await part(academy, 'back').click();
    await expect(part(academy, 'course-articles')).toContainText(copy('academy.completed'));
  });

  test('the bar at the foot of an article of a course covers neither what takes the focus nor the «Ayuda» button, which never covers it @critical', async ({ page }) => {
    for (const size of [phone, { width: 1280, height: 520 }]) {
      await page.setViewportSize(size);
      await page.goto(`/demo/academy.html?customer=${newcomer()}`);
      const academy = page.locator('tasuke-academy');
      await academy.locator('[part~="next-step-button"]').click();
      const button = part(academy, 'complete');
      await expect(button).toBeInViewport();
      const pill = page.locator('tasuke-launcher [part~="launcher-button"]');
      const bar = part(academy, size === phone ? 'read-actions' : 'read-bar');
      await expect
        .poll(async () => {
          const [above, below] = [await pill.boundingBox(), await bar.boundingBox()];
          return above !== null && below !== null && (above.y + above.height <= below.y || above.y >= below.y + below.height);
        })
        .toBe(true);
      for (let presses = 0; presses < 30; presses += 1) {
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
        const hidden = await academy.evaluate((element) => {
          const focused = element.shadowRoot?.activeElement;
          if (!focused || focused.closest('.read-foot') !== null || focused.closest('.reading-page') === null) return false;
          const limit = element.shadowRoot?.querySelector(innerWidth < 800 ? '.read-actions' : '.read-foot')?.getBoundingClientRect().top ?? innerHeight;
          return focused.getBoundingClientRect().bottom > limit + 0.5 && focused.getBoundingClientRect().height < limit;
        });
        expect(hidden).toBe(false);
      }
      await part(academy, 'back').click(); // the bar goes with the article, and the button comes back down
      await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--_tasuke-bottom-bar'))).toBe('');
    }
  });

  test('the «Ayuda» button leaves both answers in sight at the end of an article of a course, on the narrowest phone', async ({ page }) => {
    const pill = page.locator('tasuke-launcher [part~="launcher-button"]');
    const covered = async (answer: Locator): Promise<boolean> => {
      const [over, under] = [await pill.boundingBox(), await answer.boundingBox()];
      return over !== null && under !== null && over.x < under.x + under.width && over.x + over.width > under.x && over.y < under.y + under.height && over.y + over.height > under.y;
    };
    for (const height of [480, 568, 712]) {
      await page.setViewportSize({ width: 320, height });
      await page.goto(`/demo/academy.html?customer=${newcomer()}`);
      const academy = page.locator('tasuke-academy');
      await part(academy, 'next-step-button').click();
      await part(academy, 'article-resolved').click(); // the one given is wider, for its check
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expect(part(academy, 'article-unresolved')).toBeInViewport({ ratio: 1 });
      await expect.poll(async () => [await covered(part(academy, 'article-resolved')), await covered(part(academy, 'article-unresolved'))]).toEqual([false, false]);
    }
  });

  test('the question of an article of a course comes after it as any card after another, on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const academy = await openAcademy(page, '', newcomer());
    await part(academy, 'next-step-button').click();
    await expect(part(academy, 'article-question')).toBeVisible();
    const [article, question] = [await academy.locator('article.card').boundingBox(), await academy.locator('.read-foot .question').boundingBox()];
    expect(Math.round((question?.y ?? 0) - (article?.y ?? 0) - (article?.height ?? 0))).toBe(16);
  });

  test('every step of a course is a card, the next one and the others alike', async ({ page }) => {
    const academy = await openAcademy(page, '', newcomer());
    await goTo(academy, copy('academy.courses'));
    await course(academy, FIRST_STEPS).click();
    await expect(part(academy, 'course-continue')).toBeVisible();
    const fills = await part(academy, 'course-articles')
      .locator('.card')
      .evaluateAll((cards) => cards.map((card) => getComputedStyle(card).backgroundColor));
    expect(fills.length).toBeGreaterThan(4);
    expect(new Set(fills).size).toBe(1);
  });

  test('searches while the customer writes, and tells their words to nobody but the search', async ({ page }) => {
    const seen: string[] = [];
    page.on('request', (request) => seen.push(`${request.url()} ${new URL(request.url()).pathname === '/v1/me/article-search' ? '' : (request.postData() ?? '')}`));
    const academy = await openAcademy(page);
    const field = academy.getByRole('searchbox', { name: copy('academy.search') });
    await field.pressSequentially('correo', { delay: 30 });
    await expect(academy.getByRole('status').and(part(academy, 'found'))).toHaveText(copy('academy.foundMany', { count: '2', words: 'correo' }));
    await expect(titled(academy, copy('academy.foundMany', { count: '2', words: 'correo' }))).toBeVisible();
    await expect(row(academy, 'Usuario no encontrado').locator('strong')).toHaveText('correo');
    await expect(part(academy, 'topics')).toHaveCount(0);
    await expect(field).toBeFocused();
    expect(seen.filter((request) => request.includes('/v1/me/article-search'))).toHaveLength(1);

    await row(academy, 'Usuario no encontrado').click();
    await academy.getByRole('button', { name: copy('academy.results'), exact: true }).click();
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
    await academy.locator('[part~="back"]').click(); // where the article is
    await expect(titled(academy, 'Aplicación móvil')).toBeFocused();
    expect(page.url()).not.toContain('tasuke-article');
    await goTo(academy, 'Facturación');
    await row(academy, 'Descargar una factura').click();
    await expect(page).toHaveURL(new RegExp(`tasuke-article=${INVOICE}`));
    await page.goBack();
    await expect(titled(academy, 'Facturación')).toBeVisible();
    await page.goBack();
    await expect(titled(academy, 'Aplicación móvil')).toBeVisible(); // a topic has an address too (ADR-0188)
    await page.goBack();
    await expect(academy.getByRole('heading', { level: 2, name: 'Recuperar el acceso a la aplicación' })).toBeVisible();
    await page.goForward();
    await expect(titled(academy, 'Aplicación móvil')).toBeVisible();
  });

  test('a link to an article that is gone says so and leads to the rest', async ({ page }) => {
    await page.goto('/harness/academy.html?customer=reader&article-id=0198f0c1-7b2e-7c3a-9d41-00000000ffff');
    const academy = page.locator('tasuke-academy');
    await expect(academy.getByRole('alert')).toContainText(copy('errors.ARTICLE_NOT_FOUND'));
    await academy.locator('[part~="back"]').click();
    await expect(titled(academy, HOME)).toBeVisible();
  });

  test('«Reintentar» never loses the keyboard: the title takes the focus, or the button when it fails again', async ({ page }) => {
    let refusals = 2;
    const refuse = (route: Route) => ((refusals -= 1) < 0 ? route.continue() : route.abort());
    await page.route(/\/v1\/me\/academy\?/, refuse);
    await page.goto('/harness/academy.html?customer=reader');
    const academy = page.locator('tasuke-academy');
    const retry = academy.getByRole('button', { name: copy('common.retry') });
    await retry.press('Enter');
    await expect.poll(() => refusals).toBe(0);
    await expect(retry).toBeFocused();
    await retry.press('Enter');
    await expect(titled(academy, HOME)).toBeFocused();

    refusals = 1;
    await page.route(`**/v1/me/articles/${String(RECOVER)}?*`, refuse);
    await goTo(academy, 'Aplicación móvil');
    await row(academy, 'Recuperar el acceso').click();
    await retry.press('Enter');
    await expect(academy.getByRole('img', { name: 'La pantalla de Perfil' })).toBeVisible();
    await expect(titled(academy, 'Recuperar el acceso a la aplicación')).toBeFocused();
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
      await goTo(academy, copy('academy.courses'));
      await course(academy, FIRST_STEPS).click();
      await row(academy, 'Recuperar el acceso').click();
      await expect(academy.locator('[part~="inline-image"]')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await part(academy, 'complete').click(); // it goes on to the next step
      await expect(part(academy, 'step-count')).toContainText('3');
      await expectNoSidewaysScroll(page);
      await academy.locator('[part~="back"]').click();
      await expect(part(academy, 'course-articles')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await academy.locator('[part~="back"]').click();
      await goTo(academy, copy('academy.courses'));
      await expect(course(academy, FIRST_STEPS).locator('progress')).toBeVisible();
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
    await goTo(academy, copy('academy.courses'));
    await course(academy, FIRST_STEPS).click();
    await expect(academy.locator('[part~="course-continue"]')).toBeVisible();
    expect(await smallTargets(academy)).toEqual([]);
    await row(academy, 'Recuperar el acceso').click();
    await expect(academy.locator('[part~="complete"]')).toBeVisible();
    await expect(part(academy, 'read-bar').or(part(academy, 'read-actions')).first()).toBeAttached();
    expect(await smallTargets(academy)).toEqual([]);
  });

  test('reads an article in the other language from its selector, on a phone too, without another reading (ADR-0172)', async ({ page }) => {
    await page.setViewportSize(phone);
    // The fake of the host has one language: the second version is added on the way.
    await page.route(`**/v1/me/articles/${String(RECOVER)}?*`, async (route) => {
      const response = await route.fetch();
      const article = (await response.json()) as object;
      const english = new URL(route.request().url()).searchParams.get('language') === 'en' ? { language: 'en', title: 'Get your access back' } : { language: 'es' };
      await route.fulfill({ response, json: { ...article, ...english, languages: ['es', 'en'] } });
    });
    const readings: unknown[] = [];
    page.on('request', (request) => request.url().endsWith('/reading') && readings.push(request.postDataJSON()));
    const academy = await openAcademy(page, `&article-id=${String(RECOVER)}`);
    const selector = part(academy, 'article-language-current');
    await expect(academy.getByRole('button', { name: 'English' })).toHaveCount(0);
    await selector.press('Enter');
    await expect(academy.getByRole('button', { name: 'Español', exact: true })).toBeFocused();
    expect(await smallTargets(academy, ':is(.language-current, .article-language)')).toEqual([]);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(academy.getByRole('heading', { level: 2, name: 'Get your access back' })).toBeVisible();
    await expect(selector).toBeFocused();
    await expect(selector).toHaveAttribute('aria-expanded', 'false');
    await expect(selector).toContainText('English');
    // A press anywhere else folds the list.
    await selector.click();
    await expect(part(academy, 'article-language-list')).toBeVisible();
    await academy.getByRole('heading', { level: 2, name: 'Get your access back' }).click();
    await expect(part(academy, 'article-language-list')).toBeHidden();
    await expectNoSidewaysScroll(page);
    expect(readings).toEqual([{ place: 'ACADEMY', language: 'es' }]);
  });
});

