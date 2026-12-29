import { DEMO_ACADEMY, DEMO_ARTICLES, DEMO_EXAMS, DEMO_COURSES } from '../dev/demo-articles.ts';
import type { DemoExam, DemoCourse } from '../dev/demo-articles.ts';
import { answer, expectNoSidewaysScroll, goTo, newcomer, openAcademy, part, phone, smallTargets, titled } from './support/academy.ts';
import { copy, expect, test } from './support/fixtures.ts';
import type { Locator, Route } from '@playwright/test';

/** The article whose exam gives a certificate, and the course that gives one without an exam. */
const EXAM = DEMO_EXAMS[1] as DemoExam;
const ARTICLE = DEMO_ARTICLES.find(({ id }) => id === EXAM.of)?.title ?? '';
const COURSE = DEMO_COURSES[1] as DemoCourse;
/** Who the customer of the demo is, as their product calls them. */
const NAME = 'Cliente de demostración';

const see = (academy: Locator) => part(academy, 'see-certificate');
/** «Mis certificados», of the menu. */
const mine = (academy: Locator) => part(academy, 'my-certificates');
const seeMine = (academy: Locator) => goTo(academy, copy('academy.myCertificates'));
const certificate = (academy: Locator) => titled(academy, copy('academy.yourCertificate'));
const sharing = (academy: Locator) => academy.getByRole('switch', { name: copy('academy.isShared') });
/** «Ver» of one of «Mis certificados», named with its certificate. */
const view = (academy: Locator, title: string) => academy.getByRole('button', { name: `${copy('academy.see')} ${title}` });
/** The crumb that leads back to what the certificate was opened from, the only one a phone shows. */
const backTo = (academy: Locator, place: string) => part(academy, 'crumbs').getByRole('button', { name: place });

/** Walks the course to its end, and stays in it. */
async function finishCourse(academy: Locator): Promise<void> {
  await goTo(academy, copy('academy.courses'));
  await part(academy, 'course-button').filter({ hasText: COURSE.title }).click();
  await part(academy, 'course-continue').click();
  await part(academy, 'complete').click(); // it goes on to the next article
  await expect(part(academy, 'step-count')).toContainText('2');
  await part(academy, 'complete').click(); // and, after the last one, to the course
  await expect(titled(academy, COURSE.title)).toBeVisible();
}

test.describe('the certificates of <tasuke-academy> (ADR-0170 §7)', () => {
  test('passing an exam leads to its certificate, which stays in «Mis certificados», with the keyboard alone @critical', async ({ page }) => {
    await page.setViewportSize(phone);
    const academy = await openAcademy(page, '', newcomer());
    await expect(mine(academy)).toHaveCount(0);
    await goTo(academy, 'Facturación');
    await academy.getByRole('button', { name: ARTICLE }).press('Enter');
    await expect(academy.getByRole('button', { name: copy('academy.takeExam'), exact: true })).toHaveAccessibleDescription(new RegExp(`${copy('academy.examCertificate').replace('.', '\\.')}$`));
    await academy.getByRole('button', { name: copy('academy.takeExam'), exact: true }).press('Enter');
    await answer(academy, EXAM, true);
    await academy.getByRole('button', { name: copy('academy.sendAnswers') }).press('Enter');
    await expect(academy.getByRole('heading', { level: 2, name: copy('academy.examPassed') })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(see(academy)).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(certificate(academy)).toBeFocused();
    await expect(part(academy, 'crumbs')).toBeInViewport(); // the heading is for who listens only
    await expect(part(academy, 'certificate').getByRole('paragraph')).toHaveText(['Certificado', copy('academy.certifies'), NAME, copy('academy.hasPassed'), ARTICLE, 'Versión 1 del examen']);
    await expect(part(academy, 'certificate-academy')).toHaveText(DEMO_ACADEMY);
    await expect(part(academy, 'certificate')).toContainText(/\d{1,2} de [a-z]+ de \d{4}/);
    await backTo(academy, copy('academy.exam')).press('Enter');
    await expect(see(academy)).toBeFocused();
    await part(academy, 'back').press('Enter');
    await expect(see(academy)).toBeVisible(); // in the article too, from now on
    await part(academy, 'back').press('Enter');

    await seeMine(academy);
    await expect(part(academy, 'certificate-item')).toContainText(/Obtenido el \d{1,2} [a-z]{3} \d{4}/);
    const row = view(academy, ARTICLE);
    await row.press('Enter');
    await expect(certificate(academy)).toBeFocused();
    await backTo(academy, copy('academy.myCertificates')).press('Enter');
    await expect(row).toBeFocused();
    await expect(mine(academy)).toHaveText(/^\s*Mis certificados\s+1\s*$/);
  });

  test('a name corrected in the product is put in the certificate when they ask for it', async ({ page }) => {
    const customer = newcomer();
    const before = await openAcademy(page, '', customer);
    await goTo(before, copy('academy.courses'));
    await expect(part(before, 'course-button').filter({ hasText: COURSE.title })).toContainText(copy('academy.withCertificate'));
    await finishCourse(before);
    await see(before).click();
    await expect(part(before, 'certificate-name')).toHaveText(NAME);
    await expect(part(before, 'certificate-note')).toBeVisible();

    const academy = await openAcademy(page, `&name=${encodeURIComponent('Ana Pérez')}`, customer);
    await seeMine(academy);
    await view(academy, COURSE.title).click();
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
    await finishCourse(academy);
    await see(academy).click();
    await expect(part(academy, 'certificate')).toBeVisible();
    expect((await request.post('/__fake/certificates/annul', { data: { customer, id: COURSE.id } })).status()).toBe(204);
    await part(academy, 'back').click();
    await see(academy).click();
    await expect(part(academy, 'annulled')).toContainText(copy('academy.annulledText', { date: '' }).split(' el ')[0] ?? '');
    await expect(part(academy, 'certificate')).toContainText(COURSE.title);
    await expect(academy).not.toContainText(NAME);
    await part(academy, 'back').click();
    await part(academy, 'back').click();
    await seeMine(academy);
    await expect(part(academy, 'certificate-state')).toHaveText(/Anulado el \d{1,2} [a-z]{3} \d{4}/);
    await expect(part(academy, 'share-certificate')).toHaveCount(0);
  });

  test('its person makes it public, copies what they share and makes it private again, with the keyboard alone', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'Only Chromium lets a test read the clipboard');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize(phone);
    const academy = await openAcademy(page, '', newcomer());
    await finishCourse(academy);
    await see(academy).click();
    await expect(sharing(academy)).toHaveAccessibleDescription(copy('academy.shareHint'));
    await expect(sharing(academy)).not.toBeChecked();
    await sharing(academy).press('Space');
    await expect(academy.getByRole('status').filter({ hasText: copy('academy.nowPublic') })).toBeVisible();
    await expect(sharing(academy)).toBeChecked();
    await expect(sharing(academy)).toBeFocused();

    const link = await academy.getByRole('textbox', { name: copy('academy.certificateLink') }).inputValue();
    expect(link).toMatch(/^https:\/\/academia\.example\.com\/v1\/public\/certificates\/[\w-]{43}$/);
    const copied = () => page.evaluate(() => navigator.clipboard.readText());
    // Whole while they are in it: nothing of it is out of the field.
    const field = academy.getByRole('textbox', { name: copy('academy.certificateLink') });
    await field.focus();
    expect(await field.evaluate((area: HTMLTextAreaElement) => [area.scrollWidth <= area.clientWidth, area.scrollHeight <= area.clientHeight + 1])).toEqual([true, true]);
    await academy.getByRole('button', { name: copy('academy.copy'), exact: true }).press('Enter');
    await expect(academy.getByRole('button', { name: copy('academy.copiedShort'), exact: true })).toBeVisible();
    await expect(academy.getByRole('status').filter({ hasText: copy('academy.copied', { what: copy('academy.certificateLink') }) })).toHaveCount(1);
    expect(await copied()).toBe(link);
    await expect(academy.getByRole('link', { name: copy('academy.shareOnLinkedIn') })).toHaveAttribute('href', `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(link)}`);

    await expect(part(academy, 'profile-datum').first()).toBeHidden();
    await academy.getByText(copy('academy.addToProfile')).press('Enter');
    await academy.getByRole('button', { name: copy('academy.copyOf', { what: copy('academy.profileName') }) }).press('Enter');
    await expect(academy.getByRole('status').filter({ hasText: copy('academy.copied', { what: copy('academy.profileName') }) })).toBeInViewport();
    expect(await copied()).toBe(COURSE.title);

    await sharing(academy).press('Space');
    await expect(academy.getByRole('status').filter({ hasText: copy('academy.nowPrivate') })).toBeVisible();
    await expect(sharing(academy)).not.toBeChecked();
    await expect(part(academy, 'certificate-link')).toHaveCount(0);
  });

  test('one its product shows no more is only made private', async ({ page, request }) => {
    const customer = newcomer();
    const academy = await openAcademy(page, '', customer);
    await finishCourse(academy);
    await see(academy).click();
    await sharing(academy).click();
    await expect(part(academy, 'certificate-link')).toBeVisible();
    expect((await request.post('/__fake/certificates/links', { data: { customer, offered: false } })).status()).toBe(204);
    await part(academy, 'back').click();
    await see(academy).click();
    await expect(sharing(academy)).toBeChecked();
    await expect(sharing(academy)).toHaveAccessibleDescription(copy('academy.linkOff'));
    await expect(part(academy, 'certificate-link')).toHaveCount(0);
    await sharing(academy).press('Space');
    await expect(sharing(academy)).toHaveCount(0);
    await expect(academy.getByRole('status').filter({ hasText: copy('academy.nowPrivate') })).toBeFocused();
    await expect(part(academy, 'certificate-news')).toBeInViewport();
  });

  test('has the logo of the product over its colour, at most 64 × 320 px', async ({ page }) => {
    const logo = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="160" viewBox="0 0 640 160"><rect width="640" height="160" rx="24" fill="#123"/></svg>';
    await page.route('**/logos/*', (route: Route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: logo }));
    await page.route('**/v1/me/certificates/*', async (route: Route) => {
      const answered = await route.fetch();
      const certificate = (await answered.json()) as { readonly brand: object };
      return route.fulfill({ response: answered, json: { ...certificate, brand: { ...certificate.brand, logo: `${new URL(page.url()).origin}/logos/light` } } });
    });
    const academy = await openAcademy(page, '&theme=light', newcomer());
    await finishCourse(academy);
    await see(academy).click();
    const drawn = part(academy, 'certificate-logo').locator('img');
    await expect(drawn).toBeVisible();
    await expect.poll(() => drawn.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(640);
    const { width = 0, height = 0 } = (await drawn.boundingBox()) ?? {};
    expect([width <= 320, height <= 64, height > 40]).toEqual([true, true, true]);
  });

  test('«Mis certificados» shows them as certificates, two in a row where there is room, and «Compartir» leads to what shares one, beside it', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const academy = await openAcademy(page, '', newcomer());
    await finishCourse(academy);
    await part(academy, 'crumb').first().click(); // «Academia», which has the menu
    await seeMine(academy);
    await expect(part(academy, 'about')).toHaveText(copy('academy.certificatesAbout'));
    await expect(part(academy, 'certificate-state')).toHaveText(copy('academy.isPrivate'));
    const picture = (await part(academy, 'certificate-sheet').boundingBox()) ?? { width: 0, height: 0 };
    expect([picture.width > 270 && picture.width <= 345, picture.height >= 275]).toEqual([true, true]);
    await academy.getByRole('button', { name: `${copy('academy.shareIt')} ${COURSE.title}` }).press('Enter');
    await expect(academy.getByRole('heading', { level: 3, name: copy('academy.shareTitle') })).toBeFocused();
    const [sheet, card] = await Promise.all([part(academy, 'certificate'), part(academy, 'share')].map((of) => of.boundingBox()));
    expect((card?.x ?? 0) >= (sheet?.x ?? 0) + (sheet?.width ?? 0)).toBe(true);
    await sharing(academy).press('Space');
    const code = academy.getByRole('link', { name: new RegExp(copy('academy.checkAuthentic')) });
    await expect(code).toHaveAttribute('href', /certificates\/[\w-]{43}$/);
  });

  test('the medal is whole, its seal around its ring, in both sheets', async ({ page }) => {
    const academy = await openAcademy(page, '', newcomer());
    /** How far the middle of the seal is from that of its ring, and whether the drawing cuts it. The styles of the theme reach it: a class they share moves it. */
    const drawn = () =>
      academy.locator('.sheet-medal').evaluate((medal) => {
        const boxOf = (piece: Element | null | undefined): DOMRect => piece?.getBoundingClientRect() ?? new DOMRect();
        const [whole, seal, ring] = [boxOf(medal), boxOf(medal.querySelectorAll('path')[1]), boxOf(medal.querySelector('circle'))];
        const apart = Math.hypot(seal.x + seal.width / 2 - (ring.x + ring.width / 2), seal.y + seal.height / 2 - (ring.y + ring.height / 2));
        return { around: seal.width > ring.width, apart: apart > 0.5, cut: seal.top < whole.top || seal.left < whole.left || seal.right > whole.right };
      });
    const whole = { around: true, apart: false, cut: false };
    await finishCourse(academy);
    await expect.poll(drawn).toEqual(whole); // the course is read again once finished, and its sheet drawn again
    await see(academy).click();
    await expect(certificate(academy)).toBeFocused();
    await expect.poll(drawn).toEqual(whole);
  });

  for (const zoom of ['100%', '200%']) {
    test(`320 px wide, text at ${zoom}: the certificates reflow without scrolling sideways`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      const customer = newcomer();
      const larger = () => page.evaluate((size) => (document.documentElement.style.fontSize = size), zoom);
      const before = await openAcademy(page, '', customer);
      await larger();
      await finishCourse(before);
      await expect(see(before)).toBeVisible();
      await expectNoSidewaysScroll(page);
      await see(before).click();
      await expect(part(before, 'certificate')).toBeVisible();
      await expectNoSidewaysScroll(page);

      const academy = await openAcademy(page, `&name=${encodeURIComponent('Maximiliano Aristegui-Goyenechea')}`, customer);
      await larger();
      await expect(part(academy, 'finished-courses')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await seeMine(academy);
      await expect(part(academy, 'certificate-item')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await view(academy, COURSE.title).click();
      await expect(part(academy, 'name-changed')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await part(academy, 'correct-name').click();
      await expect(part(academy, 'certificate-name')).toHaveText('Maximiliano Aristegui-Goyenechea');
      await sharing(academy).click();
      await academy.getByText(copy('academy.addToProfile')).click();
      await expect(part(academy, 'profile-datum')).toHaveCount(4);
      await expectNoSidewaysScroll(page);
    });
  }

  test('everything to press is at least 44 px tall', async ({ page }) => {
    await page.setViewportSize(phone);
    const customer = newcomer();
    const before = await openAcademy(page, '', customer);
    await finishCourse(before);
    await expect(see(before)).toBeVisible();
    expect(await smallTargets(before)).toEqual([]);
    await see(before).click();
    await expect(part(before, 'certificate')).toBeVisible();

    const academy = await openAcademy(page, `&name=${encodeURIComponent('Ana Pérez')}`, customer);
    await expect(part(academy, 'finished-courses')).toBeVisible();
    expect(await smallTargets(academy)).toEqual([]);
    await seeMine(academy);
    expect(await smallTargets(academy)).toEqual([]);
    await view(academy, COURSE.title).click();
    await expect(part(academy, 'correct-name')).toBeVisible();
    await sharing(academy).click();
    await academy.getByText(copy('academy.addToProfile')).click();
    await expect(part(academy, 'copy-datum')).toHaveCount(3);
    expect(await smallTargets(academy, 'button, a, label, summary, textarea, input:not([role="switch"])')).toEqual([null]); // the label of the link, whose field is what is pressed
  });
});
