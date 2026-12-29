import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { answer, goTo, searchField, withLongExam } from './support/academy.ts';
import { serveArticles } from './support/articles.ts';
import { copy, expect, test } from './support/fixtures.ts';
import type { Page, Route } from '@playwright/test';
import { DEMO_EXAMS } from '../dev/demo-articles.ts';
import type { DemoExam } from '../dev/demo-articles.ts';
import { DEMO_PEOPLE } from '../dev/demo-people.ts';
import { DEFAULT_APPEARANCE } from '../dev/fake-api.ts';

/**
 * Pictures for design review, not assertions about behavior: `E2E_SCREENSHOTS=1 corepack pnpm turbo run test:e2e
 * --filter=@tasuke/widget` writes them to packages/widget/.impeccable/review/ (git-ignored), or to WIDGET_SHOTS_DIR. They use
 * the demo host page and its seeded demo customer (dev/demo-seed.ts): Tasuke defaults, and the fictional «Ruta Cargo» theme
 * with the brand layer off, and a fictional product appearance (ADR-0107 points 18 and 21: an accent of its own and a logo per theme). WIDGET_SHOTS_TEXT=150 takes
 * them all with the text at that size (ADR-0175).
 */
test.skip(process.env['E2E_SCREENSHOTS'] !== '1', 'screenshots are taken on request (E2E_SCREENSHOTS=1)');
const directory = process.env['WIDGET_SHOTS_DIR'] ?? fileURLToPath(new URL('../.impeccable/review/', import.meta.url));

const viewports = { desktop: { width: 1280, height: 860 }, phone: { width: 390, height: 844 } } as const;
const looks = { default: '', themed: '&theme=cargo&brand=off' } as const;

async function openLauncher(page: Page, query: string): Promise<void> {
  await page.goto(`/?customer=demo-customer${query}`);
  await page.locator('tasuke-launcher').getByRole('button', { name: copy('launcher.open') }).click();
  await expect(page.locator('tasuke-launcher [part~="home-card"]')).toBeVisible();
}

/** From the home to the full list, grouped by state. */
async function openAll(page: Page): Promise<void> {
  await page.locator('tasuke-launcher').getByRole('button', { name: copy('myTickets.all') }).click();
  await expect(page.locator('tasuke-launcher [part~="ticket"]')).toHaveCount(6);
}

test.beforeAll(() => mkdirSync(directory, { recursive: true }));

const textSize = process.env['WIDGET_SHOTS_TEXT'];
if (textSize !== undefined) test.beforeEach(({ page }) => page.addInitScript((size) => localStorage.setItem('tasuke.widget.text-size', size), textSize));

for (const [device, viewport] of Object.entries(viewports)) {
  for (const [look, query] of Object.entries(looks)) {
    test(`${device}, ${look}: the list with every status, a solved request, a request and its reply view`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openLauncher(page, query);
      await page.waitForTimeout(300); // the opening animation; a picture, not an assertion
      await page.screenshot({ path: `${directory}/${device}-${look}-home.png` });
      await openAll(page);
      await page.screenshot({ path: `${directory}/${device}-${look}-list.png` });
      await page.locator('tasuke-launcher').getByRole('button', { name: /Las fotos del avance/ }).click();
      await expect(page.locator('tasuke-launcher [part~="letter-support"]')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `${directory}/${device}-${look}-solved.png` });
      await page.locator('tasuke-launcher').getByRole('button', { name: copy('launcher.back'), exact: true }).click();
      await page.locator('tasuke-launcher').getByRole('button', { name: /No puedo subir el libro/ }).click();
      await expect(page.locator('tasuke-launcher [part~="letter"]')).toHaveCount(6); // waits for the customer: it opens on its last letter
      await page.screenshot({ path: `${directory}/${device}-${look}-thread.png` });
      await page.locator('tasuke-launcher').getByRole('button', { name: copy('thread.reply'), exact: true }).click();
      await expect(page.locator('tasuke-launcher').getByLabel(copy('thread.replyLabel'))).toBeFocused();
      await page.screenshot({ path: `${directory}/${device}-${look}-reply.png` });
    });
  }
}

test('320 px, default: the list, the request waiting for the customer, and a new request', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openLauncher(page, '');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${directory}/narrow-default-home.png` });
  await openAll(page);
  await page.screenshot({ path: `${directory}/narrow-default-list.png` });
  const launcher = page.locator('tasuke-launcher');
  await launcher.getByRole('button', { name: /No puedo subir el libro/ }).click();
  await expect(launcher.locator('[part~="letter"]')).toHaveCount(6);
  await page.screenshot({ path: `${directory}/narrow-default-thread.png` });
  await launcher.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
  await launcher.getByRole('button', { name: copy('myTickets.newTicket') }).click();
  await launcher.getByLabel(copy('newTicket.topic')).selectOption({ label: 'Aplicación móvil' }); // the topics have loaded
  await launcher.getByLabel(copy('newTicket.subtopic', { name: 'Aplicación móvil' })).selectOption({ label: 'Problema de inicio de sesión' });
  await launcher.getByLabel(copy('newTicket.subject')).fill('No puedo entrar a la app con mi correo');
  await page.screenshot({ path: `${directory}/narrow-default-new.png` });
});

test('desktop and phone, default: a new request with the course of its topic, and its confirmation', async ({ page }) => {
  for (const [device, viewport] of Object.entries(viewports)) {
    await page.setViewportSize(viewport);
    await page.goto(`/?customer=nobody-yet-${device}`); // a customer per device: the first one sends a request
    const launcher = page.locator('tasuke-launcher');
    await launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(launcher.getByText(copy('myTickets.emptyTitle'))).toBeVisible();
    await page.waitForTimeout(300);
    if (device === 'desktop') await page.screenshot({ path: `${directory}/desktop-default-empty.png` });
    await launcher.getByRole('button', { name: copy('myTickets.newTicket') }).click();
    await launcher.getByLabel(copy('newTicket.topic')).selectOption({ label: 'Aplicación móvil' });
    await launcher.getByLabel(copy('newTicket.subtopic', { name: 'Aplicación móvil' })).selectOption({ label: 'Problema de inicio de sesión' });
    await launcher.getByLabel(copy('newTicket.subject')).fill('No puedo entrar a la app con mi correo');
    await launcher.getByLabel(copy('newTicket.message')).fill('Desde ayer la app me pide iniciar sesión de nuevo y al poner mi clave dice «Usuario no encontrado».');
    await page.screenshot({ path: `${directory}/${device}-default-new.png` });
    await launcher.getByRole('button', { name: copy('newTicket.submit') }).click();
    await expect(launcher.locator('[part~="sent"]')).toBeVisible();
    await page.screenshot({ path: `${directory}/${device}-default-sent.png` });
  }
});

/** A fictional wordmark, light and dark, as the product would upload it (here an SVG: the real API only serves re-encoded raster logos). */
const wordmark = (ink: string, mark: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="72" viewBox="0 0 300 72"><rect x="4" y="12" width="48" height="48" rx="12" fill="${mark}"/><text x="66" y="48" font-family="Georgia, serif" font-size="34" font-weight="700" fill="${ink}">Obralia</text></svg>`;

/** The product appearance of the pictures: a teal accent, a white header and a wordmark per theme, on the product's own theme; `variant` as given. */
async function serveProduct(page: Page, extra: Record<string, unknown> = {}): Promise<void> {
  await page.route('**/v1/widget/appearance', (route: Route) => {
    const base = new URL(route.request().url()).origin;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...DEFAULT_APPEARANCE,
        colors: {
          light: { ...DEFAULT_APPEARANCE.colors.light, accent: '#0f766e', headerBackground: '#ffffff', headerInk: '#111827' },
          dark: { ...DEFAULT_APPEARANCE.colors.dark, accent: '#5eead4', headerBackground: '#5eead4' },
        },
        radius: 6,
        theme: 'auto', // the product's own theme: the demo page sets no theme attribute
        logo: { light: `${base}/v1/widget/logos/demo/light`, dark: `${base}/v1/widget/logos/demo/dark` },
        ...extra,
      }),
    });
  });
  await page.route('**/v1/widget/logos/**', (route: Route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: route.request().url().endsWith('dark') ? wordmark('#12172b', '#12172b') : wordmark('#111827', '#0f766e') }),
  );
}

test('desktop and phone, product appearance: an accent and a logo of the product, in light and dark', async ({ page }) => {
  await serveProduct(page);
  for (const [device, viewport] of Object.entries(viewports)) {
    for (const scheme of ['light', 'dark'] as const) {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: scheme });
      await openLauncher(page, '');
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${directory}/${device}-product-${scheme}-home.png` });
      const launcher = page.locator('tasuke-launcher');
      await launcher.getByRole('button', { name: /No puedo subir el libro/ }).click();
      await expect(launcher.locator('[part~="letter"]')).toHaveCount(6);
      await page.screenshot({ path: `${directory}/${device}-product-${scheme}-thread.png` });
    }
  }
});

test('desktop and phone, chat variant: the thread as bubbles and the composer, with the product logo, in light and dark', async ({ page }) => {
  await serveProduct(page, { variant: 'chat', productName: 'Obralia' }); // ADR-0107 point 16
  for (const [device, viewport] of Object.entries(viewports)) {
    for (const scheme of ['light', 'dark'] as const) {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: scheme });
      await openLauncher(page, '');
      const launcher = page.locator('tasuke-launcher');
      await launcher.getByRole('button', { name: /No puedo subir el libro/ }).click();
      await expect(launcher.locator('[part~="bubble"]')).toHaveCount(6);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `${directory}/${device}-chat-${scheme}-thread.png` });
      await launcher.getByLabel(copy('thread.replyLabel')).fill('Tengo la versión 4.12.0 en el celular. Ya probé cerrando sesión y vuelve a quedarse cargando.');
      await launcher.getByLabel(copy('thread.replyLabel')).focus();
      await page.screenshot({ path: `${directory}/${device}-chat-${scheme}-reply.png` });
    }
  }
});

test('the articles offered before a request, one open and the request it solved, in both variants and themes', async ({ page }) => {
  test.setTimeout(90_000);
  await serveArticles(page);
  const launcher = page.locator('tasuke-launcher');
  const sizes = { desktop: viewports.desktop, phone: viewports.phone, narrow: { width: 320, height: 640 } };
  for (const [device, viewport] of Object.entries(sizes)) {
    for (const [scheme, variant] of [
      ['light', 'case'],
      ['dark', 'chat'],
    ] as const) {
      const shot = (name: string) => page.screenshot({ path: `${directory}/${device}-${scheme}-${variant}-${name}.png` });
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto('/?customer=nobody-yet-articles');
      await launcher.evaluate((element, values) => values.forEach(([name, value]) => element.setAttribute(name, value)), [['variant', variant], ['theme', scheme]] as const);
      await launcher.getByRole('button', { name: copy('launcher.open') }).click();
      await launcher.getByRole('button', { name: copy('myTickets.newTicket') }).click();
      await launcher.getByLabel(copy('newTicket.topic')).selectOption({ label: 'Aplicación móvil' });
      await launcher.getByLabel(copy('newTicket.message')).fill('No puedo entrar desde ayer. Cambié de teléfono y me pide iniciar sesión otra vez.');
      await expect(launcher.locator('[part~="articles-toggle"]')).toContainText(copy('articles.foundMany', { count: '3' }));
      await page.waitForTimeout(300);
      await shot('articles-closed');
      await launcher.locator('[part~="articles-toggle"]').click();
      await expect(launcher.locator('[part~="article-button"]')).toHaveCount(3);
      await shot('articles');
      await launcher.locator('[part~="article-button"]').first().click();
      await expect(launcher.locator('[part~="inline-image"]')).toBeVisible();
      await shot('article');
      await launcher.locator('[part~="article-table"]').scrollIntoViewIfNeeded();
      await launcher.locator('[part~="article-question"]').scrollIntoViewIfNeeded();
      await shot('article-end');
      await launcher.getByRole('button', { name: copy('articles.yes'), exact: true }).click();
      await expect(launcher.locator('[part~="resolved"]')).toBeVisible();
      await shot('article-resolved');
    }
  }
});

// ADR-0170 §8: the academy in a page of the host.
for (const [device, viewport] of Object.entries({ ...viewports, narrow: { width: 320, height: 640 } })) {
  for (const theme of device === 'narrow' ? ['light'] : ['light', 'dark']) {
    test(`academy, ${device}, ${theme}: its home, its menu, what a search finds, a topic, an article and a course`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto(`/demo/academy.html?customer=academy-${device}-${theme}&theme=${theme}`); // a customer each: they complete articles
      const academy = page.locator('tasuke-academy');
      await expect(academy.locator('[part~="topic-button"]')).toHaveCount(4);
      await page.evaluate(() => document.fonts.ready);
      const shoot = (view: string) => page.screenshot({ path: `${directory}/academy-${device}-${theme}-${view}.png`, fullPage: true });
      await shoot('home');
      if (device !== 'desktop') {
        await academy.locator('[part~="menu-button"]').click();
        await shoot('menu');
      }
      const field = await searchField(academy);
      await field.fill('correo');
      await expect(academy.locator('[part~="results"]')).toBeVisible();
      await shoot('results');
      await field.fill('grúa torre');
      await expect(academy.locator('[part~="state"]')).toBeVisible();
      await shoot('nothing');
      await field.fill('');
      await goTo(academy, 'Aplicación móvil');
      await expect(academy.locator('[part~="topic"]')).toHaveCount(3);
      await shoot('topic');
      await academy.getByRole('button', { name: /Recuperar el acceso/ }).click();
      await expect(academy.locator('[part~="inline-image"]')).toBeVisible();
      await academy.getByRole('button', { name: copy('academy.yes'), exact: true }).click();
      await shoot('article');
      await academy.locator('[part~="back"]').click();
      await academy.getByRole('button', { name: /Subir el libro/ }).click();
      await expect(academy.locator('[part~="article-video-play"]')).toBeVisible();
      await shoot('video');
      await academy.locator('[part~="article-video-play"]').click();
      await expect.poll(() => academy.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(1);
      await shoot('video-playing');
      await page.route('**/v1/me/articles/*/videos/*', (route) => route.abort());
      await academy.locator('[part~="back"]').click();
      await academy.getByRole('button', { name: /Subir el libro/ }).click();
      await academy.locator('[part~="article-video-play"]').click();
      await expect(academy.locator('[part~="article-video-error"]')).toBeVisible();
      await shoot('video-failed');
      await academy.locator('[part~="back"]').click();
      await goTo(academy, copy('academy.courses'));
      await shoot('courses');
      await academy.locator('[part~="course-button"]').first().click();
      await academy.locator('[part~="course-continue"]').click();
      await expect(academy.locator('[part~="complete"]')).toBeVisible();
      await shoot('course-article');
      await page.screenshot({ path: `${directory}/academy-${device}-${theme}-course-article-window.png` }); // the bar where it sticks
      await academy.locator('[part~="complete"]').click(); // it goes on to the next article
      await expect(academy.locator('[part~="step-count"]')).toContainText('2');
      await shoot('course-article-second');
      await academy.locator('[part~="back"]').click();
      await expect(academy.locator('[part~="course-continue"]')).toBeVisible();
      await shoot('course');
      await academy.locator('[part~="back"]').click();
      await goTo(academy, copy('academy.home'), copy('academy.homeTitle'));
      await shoot('home-going-on');
      await goTo(academy, copy('academy.courses'));
      await academy.locator('[part~="course-button"]').last().click();
      await academy.locator('[part~="course-continue"]').click();
      await academy.locator('[part~="complete"]').click();
      await expect(academy.locator('[part~="step-count"]')).toContainText('2');
      await academy.locator('[part~="complete"]').click();
      await expect(academy.locator('[part~="course-progress"]')).toContainText('Completado');
      await shoot('course-finished');
      await academy.locator('[part~="back"]').click(); // «Academia»
      await goTo(academy, copy('academy.courses'));
      await expect(academy.locator('[part~="course-button"]').last()).toContainText('Completado');
      await shoot('courses-with-progress');
      await goTo(academy, copy('academy.home'), copy('academy.homeTitle'));
      await expect(academy.locator('[part~="finished-courses"]')).toBeVisible();
      await shoot('home-with-progress');
      await goTo(academy, 'Aplicación móvil');
      await shoot('topic-with-progress');
    });
  }
}

// ADR-0170 §7: the certificates of a customer, and one of them as it was issued, with another name in the account, with the logo of the product, and annulled.
for (const [device, viewport] of Object.entries({ ...viewports, narrow: { width: 320, height: 640 } })) {
  for (const theme of device === 'narrow' ? ['light'] : ['light', 'dark']) {
    test(`academy certificates, ${device}, ${theme}: offered, listed, issued, made public and annulled`, async ({ page, context, request }) => {
      const customer = `certified-${device}-${theme}`;
      await context.grantPermissions(['clipboard-write']);
      await page.setViewportSize(viewport);
      const academy = page.locator('tasuke-academy');
      const part = (name: string) => academy.locator(`[part~="${name}"]`);
      const shoot = (view: string) => page.screenshot({ path: `${directory}/academy-${device}-${theme}-certificate-${view}.png`, fullPage: true });
      const open = async (query = '') => {
        await page.goto(`/demo/academy.html?customer=${customer}&theme=${theme}${query}`);
        await expect(part('topic-button')).toHaveCount(4);
        await page.evaluate(() => document.fonts.ready);
      };
      const seeMine = () => goTo(academy, copy('academy.myCertificates'));
      await open();
      await goTo(academy, 'Facturación');
      await academy.getByRole('button', { name: 'Cambiar los datos de facturación' }).click();
      await expect(part('take-exam')).toBeVisible();
      await part('take-exam').click();
      await answer(academy, DEMO_EXAMS[1] as DemoExam, true);
      await part('send-answers').click();
      await expect(part('see-certificate')).toBeVisible();
      await shoot('of-exam');
      await part('see-certificate').click();
      await expect(part('certificate')).toBeVisible();
      await shoot('passed');
      await part('share-switch').click();
      await expect(part('certificate-link')).toBeVisible();
      await shoot('public');
      await part('profile').locator('summary').click();
      await part('copy-datum').first().click();
      await expect(part('share-news')).toContainText(copy('academy.profileName'));
      await shoot('public-profile');
      expect((await request.post('/__fake/certificates/links', { data: { customer, offered: false } })).status()).toBe(204);
      await part('back').click();
      await part('see-certificate').click();
      await expect(part('share-hint')).toHaveText(copy('academy.linkOff'));
      await shoot('public-off');
      expect((await request.post('/__fake/certificates/links', { data: { customer, offered: true } })).status()).toBe(204);
      await part('back').click();
      await part('back').click();
      await expect(part('see-certificate')).toBeVisible();
      await shoot('in-article');

      await part('back').click();
      await goTo(academy, copy('academy.courses'));
      await part('course-button').last().click();
      await part('course-continue').click();
      await part('complete').click(); // it goes on to the next article
      await expect(part('step-count')).toContainText('2');
      await part('complete').click(); // and, after the last one, to the course
      await expect(part('see-certificate')).toBeVisible();
      await shoot('in-course');
      await part('back').click();
      await goTo(academy, copy('academy.home'), copy('academy.homeTitle'));
      await shoot('home');
      await seeMine();
      await expect(part('certificate-button')).toHaveCount(2);
      await shoot('list');
      await part('share-certificate').first().click(); // that of the course, which is private
      await expect(academy.getByRole('heading', { name: copy('academy.shareTitle') })).toBeFocused();
      await shoot('share');
      await part('share-switch').click();
      await expect(part('certificate-link')).toBeVisible();
      await part('copy-link').click();
      await shoot('shared');
      await part('back').click();

      await page.route('**/logos/*', (route: Route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: wordmark('#ffffff', '#ffffff') }));
      await page.route('**/v1/me/certificates/**', async (route: Route) => {
        const { origin } = new URL(page.url());
        const answered = await route.fetch();
        const certificate = (await answered.json()) as { readonly brand: object };
        return route.fulfill({ response: answered, json: { ...certificate, brand: { ...certificate.brand, logo: `${origin}/logos/light` } } });
      });
      await open(`&name=${encodeURIComponent('María José Fernández Ossandón')}`);
      await seeMine();
      await part('certificate-button').last().click(); // the one issued before, with the other name
      await expect(part('name-changed')).toBeVisible();
      await shoot('name-changed');
      await part('correct-name').click();
      await expect(part('certificate-news')).toBeFocused();
      await shoot('corrected');
      const { of: id } = DEMO_EXAMS[1] as DemoExam;
      expect((await request.post('/__fake/certificates/annul', { data: { customer, id } })).status()).toBe(204);
      await part('back').click();
      await part('certificate-button').last().click();
      await expect(part('annulled')).toBeVisible();
      await shoot('annulled');
    });
  }
}

// ADR-0170 §7: the designs a product may give its certificates, with what stretches them: another brand, a signature, a logo, long texts.
test('academy certificates: every header with every frame, a light brand, long texts and a signature', async ({ page }) => {
  const academy = page.locator('tasuke-academy');
  const part = (name: string) => academy.locator(`[part~="${name}"]`);
  let changed: Record<string, unknown> = {};
  await page.route('**/logos/*', (route: Route) => {
    const tall = route.request().url().endsWith('tall');
    const body = tall ? '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="240" viewBox="0 0 80 240"><rect width="80" height="240" rx="20" fill="#0f766e"/></svg>' : wordmark('#ffffff', '#ffffff');
    return route.fulfill({ status: 200, contentType: 'image/svg+xml', body });
  });
  await page.route('**/v1/me/certificates**', async (route: Route) => {
    const { origin } = new URL(page.url());
    const answered = await route.fetch();
    type Certificate = Record<string, unknown> & { design: object; brand: object };
    const body = (await answered.json()) as Certificate & { items?: Certificate[] };
    const change = (of: Certificate) => {
      const { design, brand, logo, ...rest } = changed as { design?: object; brand?: object; logo?: string };
      return { ...of, ...rest, design: { ...of.design, ...design }, brand: { ...of.brand, ...brand, ...(logo === undefined ? {} : { logo: `${origin}/logos/${logo}` }) } };
    };
    return route.fulfill({ response: answered, json: body.items === undefined ? change(body) : { items: body.items.map(change) } });
  });
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/demo/academy.html?customer=designs&theme=light');
  await expect(part('topic-button')).toHaveCount(4);
  await goTo(academy, copy('academy.courses'));
  await part('course-button').last().click();
  await part('course-continue').click();
  await part('complete').click();
  await expect(part('step-count')).toContainText('2');
  await part('complete').click();
  await expect(part('see-certificate')).toBeVisible();
  const shoot = async (name: string): Promise<void> => {
    await expect(part('certificate')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await part('certificate').screenshot({ path: `${directory}/academy-design-${name}.png` });
  };
  const see = async (change: Record<string, unknown>, name: string): Promise<void> => {
    changed = change;
    await part('see-certificate').click();
    await shoot(name);
    await part('back').click();
  };
  const signature = { name: 'Elena Prado', role: 'Dirección de capacitación' };
  const teal = { header: '#0f766e', accent: '#0f766e' };
  for (const header of ['band', 'logo', 'name']) {
    for (const frame of ['classic', 'plain', 'none']) await see({ design: { header, frame, medal: frame !== 'none' }, ...(header === 'logo' ? { brand: teal, signature } : {}) }, `${header}-${frame}`);
  }
  const yellow = { header: '#fde047', headerInk: '#111827', accent: '#7a6a00' };
  await see({ brand: yellow, signature: { name: 'Elena Prado', role: '' } }, 'light');
  await see({ design: { header: 'logo' }, logo: 'tall' }, 'tall-logo');
  const long = {
    name: 'M'.repeat(80),
    title: 'Todo lo que hay que saber para presupuestar, comprar y rendir una obra de principio a fin, con sus permisos, sus plazos y cada documento que pide el mandante antes de dar por recibida una entrega.',
    academyName: 'Academia de Capacitación Permanente del Pacífico Sur y sus Obras Asociadas Ltda',
    signature: { name: 'Elena Margarita Prado de las Mercedes Santibáñez y Fuenzalida', role: 'Directora corporativa de capacitación y desarrollo organizacional' },
  };
  await see(long, 'long');
  await academy.evaluate((element) => element.setAttribute('lang', 'en'));
  await see({ brand: teal, signature }, 'english');
});

// ADR-0170 §10: the progress of the company, for whoever follows it: its place in the menu, its people, by pages too, with what some of them did, and the same by course and by article.
for (const [device, viewport] of Object.entries({ ...viewports, narrow: { width: 320, height: 640 } })) {
  for (const theme of device === 'narrow' ? ['light'] : ['light', 'dark']) {
    test(`academy company, ${device}, ${theme}: offered, listed, by pages, and what each did`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const academy = page.locator('tasuke-academy');
      const part = (name: string) => academy.locator(`[part~="${name}"]`);
      const shoot = (view: string) => page.screenshot({ path: `${directory}/academy-${device}-${theme}-company-${view}.png`, fullPage: true });
      const open = async () => {
        await page.goto(`/demo/academy.html?customer=follower-${device}-${theme}&theme=${theme}&follows=1`);
        await expect(part('topic-button')).toHaveCount(4);
        await page.evaluate(() => document.fonts.ready);
      };
      const follow = () => goTo(academy, copy('academy.companyProgress'));
      await open();
      await shoot('home');
      await goTo(academy, copy('academy.courses'));
      await part('course-button').last().click();
      await part('course-continue').click();
      // Completing a step goes on to the next; after the last one the page of the course says it is finished.
      await part('complete').click();
      await expect(part('complete')).toHaveCount(1);
      await part('complete').click();
      await expect(part('course-receives')).toBeVisible();
      await part('back').click();
      await goTo(academy, copy('academy.home'), copy('academy.homeTitle'));
      if (device !== 'desktop') await part('menu-button').click();
      await expect(part('my-certificates')).toBeVisible();
      await shoot('home-with-certificates');
      if (device !== 'desktop') await part('menu-button').click();
      await follow();
      await expect(part('person-button')).toHaveCount(DEMO_PEOPLE.length);
      await shoot('list');
      for (const [at, view] of [[0, 'person'], [1, 'person-few'], [2, 'person-long-name'], [5, 'person-exam-only']] as const) {
        const row = part('person-button').nth(at);
        if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
        await expect(part('accomplishment').first()).toBeAttached();
        await shoot(view);
      }
      await part('company-way').last().click();
      await expect(part('done-articles')).toBeVisible();
      await shoot('by-subject');
      for (const [title, view] of [['Primeros pasos en la obra', 'subject-course'], ['por 4 personas', 'subject-article'], ['Examen aprobado por 2 personas', 'subject-exam']] as const) {
        const row = part('subject-button').filter({ hasText: title }).last();
        if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
        await expect(part('subject-people')).toBeVisible();
        await shoot(view);
      }

      await page.route(/\/company-progress\/[^?]+\?/, (route: Route) => route.continue({ url: route.request().url().replace('limit=100', 'limit=3') }));
      await open();
      await follow();
      await expect(part('more-people')).toBeVisible();
      await shoot('pages');
      await page.route('**/company-progress/people?*cursor=*', (route: Route) => route.abort());
      await part('more-people').click();
      await expect(part('more-error')).toBeVisible();
      await shoot('page-failed');
      await part('company-way').last().click();
      await part('subject-button').filter({ hasText: 'por 4 personas' }).click();
      await expect(part('more-people')).toBeVisible();
      await shoot('subject-pages');

      await page.route('**/company-progress/people?*', (route: Route) => route.fulfill({ json: { total: 0, items: [], nextCursor: null } }));
      await open();
      await follow();
      await expect(academy.getByText(copy('academy.noPeopleTitle'))).toBeVisible();
      await shoot('nobody');
      await page.route('**/company-progress/people?*', (route: Route) => route.fulfill({ status: 403, contentType: 'application/problem+json', json: { type: 'about:blank', title: 'Not allowed', status: 403, code: 'COMPANY_PROGRESS_NOT_ALLOWED' } }));
      await open();
      await follow();
      await expect(academy.getByText(copy('academy.companyGone'))).toBeVisible();
      await shoot('gone');
    });
  }
}

// ADR-0170 §6: the exam of an article, and the one a course ends with.
for (const [device, viewport] of Object.entries({ ...viewports, narrow: { width: 320, height: 640 } })) {
  for (const theme of device === 'narrow' ? ['light'] : ['light', 'dark']) {
    test(`academy exams, ${device}, ${theme}: offered, asked, looked over, corrected and passed`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const academy = page.locator('tasuke-academy');
      const part = (name: string) => academy.locator(`[part~="${name}"]`);
      const shoot = (view: string, fullPage = true) => page.screenshot({ path: `${directory}/academy-${device}-${theme}-exam-${view}.png`, fullPage });
      const open = async (customer: string) => {
        await page.goto(`/demo/academy.html?customer=exams-${device}-${theme}${customer}&theme=${theme}`);
        await expect(part('topic-button')).toHaveCount(4);
        await page.evaluate(() => document.fonts.ready);
      };
      const forCourse = async () => {
        await goTo(academy, copy('academy.courses'));
        await part('course-button').first().click();
        await expect(part('course-exam')).toBeVisible();
      };
      /** Goes on from the question on screen, with these answers; without any, it stays unanswered. */
      const goOn = async (...labels: readonly string[]) => {
        for (const label of labels) await academy.getByLabel(label, { exact: true }).check();
        await part('next-question').click();
      };
      const sent = async (view?: string) => {
        await part('send-answers').click();
        await expect(part('exam-result').getByRole('heading', { level: 2 })).toBeFocused();
        if (view !== undefined) await shoot(view);
      };
      const [ofArticle, course] = [DEMO_EXAMS[1] as DemoExam, DEMO_EXAMS[0] as DemoExam];

      await open('');
      await goTo(academy, 'Facturación');
      await academy.getByRole('button', { name: 'Cambiar los datos de facturación' }).click();
      await expect(part('take-exam')).toBeVisible();
      await shoot('offered');
      await part('take-exam').click();
      await answer(academy, ofArticle, true);
      await shoot('answered');
      await sent('passed');
      await part('back').click();
      await expect(part('completed')).toContainText('Aprobado');
      await shoot('article-passed');
      await part('back').click();

      await forCourse();
      await shoot('course');
      await part('course-exam').click();
      await expect(part('question')).toBeVisible();
      await shoot('asked');
      await goOn('Solo, cuando el teléfono vuelve a tener señal');
      await academy.getByLabel('Administrador', { exact: true }).check();
      await shoot('several');
      await goOn();
      await goOn();
      await goOn(copy('academy.isFalse'));
      await part('send-answers').click();
      await expect(part('exam-error')).toBeVisible();
      await shoot('unanswered');
      await part('answer').nth(2).click();
      await expect(part('question')).toBeVisible();
      await shoot('put-right');
      await goOn(copy('academy.isFalse'));
      await sent('failed');
      for (const view of [undefined, 'exhausted']) {
        await part('try-again').click();
        await answer(academy, course, false);
        await sent(view);
      }

      await open('-again');
      await forCourse();
      await part('course-exam').click();
      await answer(academy, course, true);
      await part('answer').last().click();
      await goOn(copy('academy.isTrue'));
      await sent('course-passed');

      await withLongExam(page);
      await open('-long');
      await forCourse();
      await part('course-exam').click();
      await expect(part('exam-step')).toHaveCount(41);
      for (let question = 0; question < 12; question += 1) await goOn('Al cerrar la obra');
      await expect(part('question-place')).toContainText('13');
      await shoot('long', false);
    });
  }
}

// ADR-0175: the steps that make the text larger, and the whole at the largest one, where the header has the least room (the product's logo beside a title).
for (const [device, viewport] of Object.entries({ ...viewports, narrow: { width: 320, height: 640 } })) {
  for (const theme of device === 'narrow' ? ['light'] : ['light', 'dark']) {
    test(`text size, ${device}, ${theme}: the steps in the panel and in the academy, and their views at 150 %`, async ({ page }) => {
      test.skip(textSize !== undefined, 'it goes through the sizes itself');
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: theme as 'light' | 'dark' });
      await serveProduct(page);
      const [launcher, academy] = [page.locator('tasuke-launcher'), page.locator('tasuke-academy')];
      const shoot = (view: string, fullPage = false) => page.screenshot({ path: `${directory}/text-size-${device}-${theme}-${view}.png`, fullPage });
      const newTicket = async (): Promise<void> => {
        await launcher.getByRole('button', { name: copy('myTickets.newTicket') }).click();
        await expect(launcher.getByLabel(copy('newTicket.subject'))).toBeVisible();
      };
      await openLauncher(page, '');
      await page.waitForTimeout(300);
      await newTicket();
      await shoot('100-new');
      await launcher.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
      await launcher.locator('[part~="text-size-button"]').click();
      await shoot('100-steps');
      for (let step = 0; step < 3; step += 1) await launcher.locator('[part~="text-size-larger"]').click();
      await shoot('150-steps');
      await launcher.locator('[part~="text-size-button"]').click();
      await shoot('150-home');
      await newTicket();
      await shoot('150-new');
      await launcher.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
      await launcher.getByRole('button', { name: /No puedo subir el libro/ }).click();
      await expect(launcher.locator('[part~="letter"]')).toHaveCount(6);
      await shoot('150-thread');
      await page.goto(`/demo/academy.html?customer=text-${device}-${theme}&theme=${theme}`);
      await expect(academy.locator('[part~="topic-button"]')).toHaveCount(4);
      await page.evaluate(() => document.fonts.ready);
      await shoot('150-academy-home', true);
      await goTo(academy, 'Aplicación móvil');
      await academy.getByRole('button', { name: /Recuperar el acceso/ }).click();
      await expect(academy.locator('[part~="inline-image"]')).toBeVisible();
      await shoot('150-academy-article', true);
      for (let step = 0; step < 3; step += 1) await academy.locator('[part~="text-size-smaller"]').click();
      await shoot('100-academy-article', true);
    });
  }
}
