import { DEMO_ACADEMY, DEMO_ARTICLES } from '../dev/demo-articles.ts';
import { copy, expect, test } from './support/fixtures.ts';
import type { Locator, Page } from '@playwright/test';

const phone = { width: 390, height: 844 };
const idOf = (title: string) => DEMO_ARTICLES.find((article) => article.title === title)?.id;
const RECOVER = idOf('Recuperar el acceso a la aplicación');
const INVOICE = idOf('Descargar una factura');

async function openAcademy(page: Page, query = ''): Promise<Locator> {
  const academy = page.locator('tasuke-academy');
  await page.goto(`/harness/academy.html?customer=reader${query}`);
  await expect(academy.locator('h2').first()).toBeVisible();
  return academy;
}
const row = (academy: Locator, title: string | RegExp) => academy.locator('[part~="article-button"]').filter({ hasText: title });
const events = (page: Page) => page.evaluate(() => (window as unknown as { __events: Array<{ type: string; detail: unknown }> }).__events);

/** Neither the page nor anything in the element is wider than the window. */
async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const outside = await page.evaluate(() => {
    const root = document.documentElement;
    const inside = [...(document.querySelector('tasuke-academy')?.shadowRoot?.querySelectorAll<HTMLElement>('*') ?? [])];
    // The table scrolls inside its own box (`article-table`), which does fit.
    const wide = inside.filter((element) => element.closest('[part~="article-table"] *') === null && element.getClientRects().length > 0 && element.getBoundingClientRect().right > root.clientWidth + 0.5);
    return { page: root.scrollWidth - root.clientWidth, wide: wide.map((element) => element.getAttribute('part') ?? element.tagName) };
  });
  expect(outside).toEqual({ page: 0, wide: [] });
}

test.describe('<tasuke-academy> (ADR-0170 §8)', () => {
  test('goes from a section to an article and back with the keyboard, focus and all @critical', async ({ page }) => {
    await page.setViewportSize(phone);
    const academy = await openAcademy(page);
    await expect(academy.getByRole('heading', { level: 2, name: DEMO_ACADEMY })).toBeVisible();
    await expect(academy.getByRole('heading', { level: 3 })).toHaveText(['Aplicación móvil', 'Facturación', 'Presupuestos', copy('academy.other')]);
    await expect(academy.getByText(copy('academy.note'))).toBeVisible();

    const all = academy.getByRole('button', { name: copy('academy.all', { count: '7' }) });
    await all.focus();
    await page.keyboard.press('Enter');
    const section = academy.getByRole('heading', { level: 2, name: 'Aplicación móvil' });
    await expect(section).toBeFocused();
    await expect(academy.getByRole('heading', { level: 3 })).toHaveText(['Problema de inicio de sesión', 'Subir archivos']);
    await expect(academy.locator('[part~="article-button"]')).toHaveCount(7);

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
    await expect(academy.getByRole('status')).toHaveText(copy('academy.thanks'));

    await academy.getByRole('button', { name: copy('academy.backToSection', { section: 'Aplicación móvil' }) }).click();
    await expect(row(academy, 'Recuperar el acceso')).toBeFocused();
    await academy.getByRole('button', { name: copy('academy.back') }).click();
    await expect(all).toBeFocused();
    await expect(all).toBeInViewport();
    expect(await events(page)).toEqual([
      { type: 'tasuke:article-opened', detail: { articleId: RECOVER } },
      { type: 'tasuke:article-closed', detail: { articleId: RECOVER } },
    ]);
  });

  test('searches while the customer writes, and tells their words to nobody but the search', async ({ page }) => {
    const seen: string[] = [];
    page.on('request', (request) => seen.push(`${request.url()} ${new URL(request.url()).pathname === '/v1/me/article-search' ? '' : (request.postData() ?? '')}`));
    const academy = await openAcademy(page);
    const field = academy.getByRole('searchbox', { name: copy('academy.search') });
    await field.pressSequentially('correo', { delay: 30 });
    await expect(academy.getByRole('status')).toHaveText(copy('academy.foundMany', { count: '2' }));
    await expect(academy.locator('[part~="section"]')).toHaveCount(0);
    await expect(field).toBeFocused();
    expect(seen.filter((request) => request.includes('/v1/me/article-search'))).toHaveLength(1);

    await row(academy, 'Usuario no encontrado').click();
    await academy.getByRole('button', { name: copy('academy.backToResults') }).click();
    await expect(field).toHaveValue('correo');
    await expect(row(academy, 'Usuario no encontrado')).toBeFocused();

    await field.fill('');
    await expect(academy.locator('[part~="section"]')).toHaveCount(4);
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
    await expect(academy.getByRole('heading', { level: 2, name: DEMO_ACADEMY })).toBeFocused();
    expect(page.url()).not.toContain('tasuke-article');
    await row(academy, 'Descargar una factura').click();
    await expect(page).toHaveURL(new RegExp(`tasuke-article=${INVOICE}`));
    await page.goBack();
    await expect(academy.getByRole('heading', { level: 2, name: DEMO_ACADEMY })).toBeVisible();
    await page.goBack();
    await expect(academy.getByRole('heading', { level: 2, name: 'Recuperar el acceso a la aplicación' })).toBeVisible();
    await page.goForward();
    await expect(academy.getByRole('heading', { level: 2, name: DEMO_ACADEMY })).toBeVisible();
  });

  test('a link to an article that is gone says so and leads to the rest', async ({ page }) => {
    await page.goto('/harness/academy.html?customer=reader&article-id=0198f0c1-7b2e-7c3a-9d41-00000000ffff');
    const academy = page.locator('tasuke-academy');
    await expect(academy.getByRole('alert')).toContainText(copy('errors.ARTICLE_NOT_FOUND'));
    await academy.locator('[part~="back"]').click();
    await expect(academy.getByRole('heading', { level: 2, name: DEMO_ACADEMY })).toBeVisible();
  });

  test('lives with the widget on a page: each file defines its own elements, and the font is added once', async ({ page }) => {
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(error.message));
    page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
    const academy = await openAcademy(page, '&widget=1');
    const launcher = page.locator('tasuke-launcher');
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
    await expect(academy.getByRole('heading', { level: 2, name: copy('academy.title') })).toBeVisible();
    await expect(academy.getByRole('heading', { level: 3 })).toHaveText(['Facturas', 'App de obra']);
  });

  for (const zoom of ['100%', '200%']) {
    test(`320 px wide, text at ${zoom}: every view reflows without scrolling sideways`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      const academy = await openAcademy(page);
      await page.evaluate((size) => (document.documentElement.style.fontSize = size), zoom);
      await expectNoSidewaysScroll(page);
      await academy.getByRole('searchbox').fill('correo');
      await expect(academy.locator('[part~="results"]')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await academy.getByRole('searchbox').fill('');
      await academy.locator('[part~="all-articles"]').click();
      await expect(academy.locator('[part~="topic"]')).toHaveCount(3);
      await expectNoSidewaysScroll(page);
      await row(academy, 'Recuperar el acceso').click();
      await expect(academy.locator('[part~="inline-image"]')).toBeVisible();
      await expectNoSidewaysScroll(page);
    });
  }

  test('everything to press is at least 44 px tall', async ({ page }) => {
    await page.setViewportSize(phone);
    const academy = await openAcademy(page);
    const small = () =>
      academy.evaluate((element) =>
        [...(element.shadowRoot?.querySelectorAll('button, input') ?? [])].filter((target) => target.getBoundingClientRect().height < 44).map((target) => target.getAttribute('part')),
      );
    expect(await small()).toEqual([]);
    await row(academy, 'Recuperar el acceso').click();
    await expect(academy.locator('[part~="article-question"]')).toBeVisible();
    expect(await small()).toEqual([]);
  });
});
