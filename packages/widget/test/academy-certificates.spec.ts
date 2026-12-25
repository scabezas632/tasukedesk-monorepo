import { DEMO_ACADEMY, DEMO_ARTICLES, DEMO_EXAMS, DEMO_PATHS } from '../dev/demo-articles.ts';
import type { DemoExam, DemoPath } from '../dev/demo-articles.ts';
import { answer, expectNoSidewaysScroll, newcomer, openAcademy, part, phone, smallTargets, titled } from './support/academy.ts';
import { copy, expect, test } from './support/fixtures.ts';
import type { Locator, Route } from '@playwright/test';

/** The article whose exam gives a certificate, and the path that gives one without an exam. */
const EXAM = DEMO_EXAMS[1] as DemoExam;
const ARTICLE = DEMO_ARTICLES.find(({ id }) => id === EXAM.of)?.title ?? '';
const PATH = DEMO_PATHS[1] as DemoPath;
/** Who the customer of the demo is, as their product calls them. */
const NAME = 'Cliente de demostración';

const see = (academy: Locator) => academy.getByRole('button', { name: copy('academy.seeCertificate'), exact: true });
const mine = (academy: Locator) => academy.getByRole('button', { name: copy('academy.myCertificates') });
const certificate = (academy: Locator) => titled(academy, copy('academy.yourCertificate'));

/** Walks the path to its end, and stays in it. */
async function finishPath(academy: Locator): Promise<void> {
  await part(academy, 'path-button').filter({ hasText: PATH.title }).click();
  await part(academy, 'path-continue').click();
  for (const onwards of ['next', 'to-path']) {
    await part(academy, 'complete').click();
    await part(academy, onwards).click();
  }
  await expect(titled(academy, PATH.title)).toBeVisible();
}

test.describe('the certificates of <tasuke-academy> (ADR-0170 §7)', () => {
  test('passing an exam leads to its certificate, which stays in «Mis certificados», with the keyboard alone @critical', async ({ page }) => {
    await page.setViewportSize(phone);
    const academy = await openAcademy(page, '', newcomer());
    await expect(mine(academy)).toHaveCount(0);
    await academy.getByRole('button', { name: ARTICLE }).press('Enter');
    await expect(academy.getByRole('button', { name: copy('academy.takeExam'), exact: true })).toHaveAccessibleDescription(new RegExp(`${copy('academy.examCertificate').replace('.', '\\.')}$`));
    await academy.getByRole('button', { name: copy('academy.takeExam'), exact: true }).press('Enter');
    await answer(academy, EXAM, true);
    await academy.getByRole('button', { name: copy('academy.sendAnswers') }).press('Enter');
    await expect(academy.getByRole('heading', { level: 3, name: copy('academy.examPassed') })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(see(academy)).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(certificate(academy)).toBeFocused();
    await expect(certificate(academy)).toBeInViewport();
    await expect(part(academy, 'certificate').getByRole('paragraph')).toHaveText([DEMO_ACADEMY, copy('academy.certificate'), NAME, copy('academy.hasPassed'), ARTICLE, /^\d{1,2} [a-z]{3} \d{4} · Versión 1 del examen$/]);
    await academy.getByRole('button', { name: copy('academy.backToExam') }).press('Enter');
    await expect(see(academy)).toBeFocused();
    await part(academy, 'back').press('Enter');
    await expect(see(academy)).toBeVisible(); // in the article too, from now on
    await part(academy, 'back').press('Enter');

    await mine(academy).press('Enter');
    await expect(titled(academy, copy('academy.myCertificates'))).toBeFocused();
    const row = part(academy, 'certificate-button');
    await expect(row).toHaveText(new RegExp(`${ARTICLE}\\s+Obtenido el \\d{1,2} [a-z]{3} \\d{4}`));
    await row.press('Enter');
    await expect(certificate(academy)).toBeFocused();
    await academy.getByRole('button', { name: copy('academy.backTo', { place: copy('academy.myCertificates') }) }).press('Enter');
    await expect(row).toBeFocused();
    await part(academy, 'back').press('Enter');
    await expect(mine(academy)).toBeFocused();
  });

  test('a name corrected in the product is put in the certificate when they ask for it', async ({ page }) => {
    const customer = newcomer();
    const before = await openAcademy(page, '', customer);
    await expect(part(before, 'path-button').filter({ hasText: PATH.title })).toContainText(copy('academy.withCertificate'));
    await finishPath(before);
    await see(before).click();
    await expect(part(before, 'certificate-name')).toHaveText(NAME);
    await expect(part(before, 'certificate-note')).toBeVisible();

    const academy = await openAcademy(page, `&name=${encodeURIComponent('Ana Pérez')}`, customer);
    await mine(academy).click();
    await part(academy, 'certificate-button').click();
    await expect(part(academy, 'certificate-name')).toHaveText(NAME);
    await expect(part(academy, 'name-changed')).toContainText(copy('academy.nameChanged', { name: 'Ana Pérez' }));
    await academy.getByRole('button', { name: copy('academy.correctName') }).press('Enter');
    await expect(academy.getByRole('status').filter({ hasText: copy('academy.nameCorrected') })).toBeFocused();
    await expect(part(academy, 'certificate-news')).toBeInViewport();
    await expect(part(academy, 'certificate-name')).toHaveText('Ana Pérez');
    await expect(part(academy, 'name-changed')).toHaveCount(0);
  });

  test('one the team annulled says so, without the name', async ({ page, request }) => {
    const customer = newcomer();
    const academy = await openAcademy(page, '', customer);
    await finishPath(academy);
    await see(academy).click();
    await expect(part(academy, 'certificate')).toBeVisible();
    expect((await request.post('/__fake/certificates/annul', { data: { customer, id: PATH.id } })).status()).toBe(204);
    await part(academy, 'back').click();
    await see(academy).click();
    await expect(part(academy, 'annulled')).toContainText(PATH.title);
    await expect(academy).not.toContainText(NAME);
    await part(academy, 'back').click();
    await part(academy, 'back').click();
    await mine(academy).click();
    await expect(part(academy, 'certificate-button')).toHaveText(/Anulado el \d{1,2} [a-z]{3} \d{4}/);
  });

  test('has the logo of the product over its colour, at most 32 × 160 px, the one of each theme', async ({ page }) => {
    const logo = (fill: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="160" viewBox="0 0 640 160"><rect width="640" height="160" rx="24" fill="${fill}"/></svg>`;
    await page.route('**/logos/*', (route: Route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: logo(route.request().url().endsWith('dark') ? '#fff' : '#123') }));
    await page.route('**/v1/me/certificates/*', async (route: Route) => {
      const answered = await route.fetch();
      return route.fulfill({ response: answered, json: { ...((await answered.json()) as object), logo: { light: `${new URL(page.url()).origin}/logos/light`, dark: `${new URL(page.url()).origin}/logos/dark` } } });
    });
    const academy = await openAcademy(page, '&theme=light', newcomer());
    await finishPath(academy);
    await see(academy).click();
    const [light, dark] = [part(academy, 'certificate-logo').locator('.logo-light'), part(academy, 'certificate-logo').locator('.logo-dark')];
    await expect(light).toBeVisible();
    await expect(dark).toBeHidden();
    await expect.poll(() => light.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(640);
    const { width = 0, height = 0 } = (await light.boundingBox()) ?? {};
    expect([width <= 160, height <= 32, height > 20]).toEqual([true, true, true]);
    await academy.evaluate((element) => element.setAttribute('theme', 'dark'));
    await expect(dark).toBeVisible();
    await expect(light).toBeHidden();
  });

  for (const zoom of ['100%', '200%']) {
    test(`320 px wide, text at ${zoom}: the certificates reflow without scrolling sideways`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      const customer = newcomer();
      const larger = () => page.evaluate((size) => (document.documentElement.style.fontSize = size), zoom);
      const before = await openAcademy(page, '', customer);
      await larger();
      await finishPath(before);
      await expect(see(before)).toBeVisible();
      await expectNoSidewaysScroll(page);
      await see(before).click();
      await expect(part(before, 'certificate')).toBeVisible();
      await expectNoSidewaysScroll(page);

      const academy = await openAcademy(page, `&name=${encodeURIComponent('Maximiliano Aristegui-Goyenechea')}`, customer);
      await larger();
      await expect(mine(academy)).toBeVisible();
      await expectNoSidewaysScroll(page);
      await mine(academy).click();
      await expect(part(academy, 'certificate-button')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await part(academy, 'certificate-button').click();
      await expect(part(academy, 'name-changed')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await part(academy, 'correct-name').click();
      await expect(part(academy, 'certificate-name')).toHaveText('Maximiliano Aristegui-Goyenechea');
      await expectNoSidewaysScroll(page);
    });
  }

  test('everything to press is at least 44 px tall', async ({ page }) => {
    await page.setViewportSize(phone);
    const customer = newcomer();
    const before = await openAcademy(page, '', customer);
    await finishPath(before);
    await expect(see(before)).toBeVisible();
    expect(await smallTargets(before)).toEqual([]);
    await see(before).click();
    await expect(part(before, 'certificate')).toBeVisible();

    const academy = await openAcademy(page, `&name=${encodeURIComponent('Ana Pérez')}`, customer);
    await expect(mine(academy)).toBeVisible();
    expect(await smallTargets(academy)).toEqual([]);
    await mine(academy).click();
    await part(academy, 'certificate-button').click();
    await expect(part(academy, 'correct-name')).toBeVisible();
    expect(await smallTargets(academy)).toEqual([]);
  });
});
