import { randomBytes } from 'node:crypto';
import { DEMO_ARTICLES, DEMO_EXAMS, DEMO_PATHS } from '../dev/demo-articles.ts';
import type { DemoExam } from '../dev/demo-articles.ts';
import { copy, expect, test } from './support/fixtures.ts';
import type { Locator, Page } from '@playwright/test';

const phone = { width: 390, height: 844 };
const [PATH, ARTICLE] = DEMO_EXAMS as [DemoExam, DemoExam];
const PATH_TITLE = DEMO_PATHS.find(({ id }) => id === PATH.of)?.title ?? '';
const ARTICLE_TITLE = DEMO_ARTICLES.find(({ id }) => id === ARTICLE.of)?.title ?? '';

/** The academy as somebody who did nothing in it yet: what a customer does stays for as long as the host runs. */
async function openAcademy(page: Page): Promise<Locator> {
  const academy = page.locator('tasuke-academy');
  await page.goto(`/harness/academy.html?customer=examined-${randomBytes(4).toString('hex')}`);
  await expect(academy.locator('h2').first()).toBeVisible();
  return academy;
}
const part = (academy: Locator, name: string) => academy.locator(`[part~="${name}"]`);
const titled = (academy: Locator, name: string) => academy.getByRole('heading', { level: 2, name });
const takeExam = (academy: Locator) => academy.getByRole('button', { name: copy('academy.takeExam'), exact: true });
const send = (academy: Locator) => academy.getByRole('button', { name: copy('academy.sendAnswers') });
const saidOf = (answer: string): string => (answer === 'TRUE' ? copy('academy.isTrue') : answer === 'FALSE' ? copy('academy.isFalse') : answer);

/** Answers what is asked: everything right, or everything wrong. */
async function answer(academy: Locator, { questions }: DemoExam, right: boolean): Promise<void> {
  for (const [at, question] of questions.entries()) {
    const labels = (question.options.length === 0 ? ['TRUE', 'FALSE'] : question.options).filter((option) => question.right.includes(option) === right).map(saidOf);
    const group = academy.getByRole('group').nth(at);
    for (const label of question.kind === 'SEVERAL' ? labels : labels.slice(0, 1)) await group.getByLabel(label, { exact: true }).check();
  }
}

/** Neither the page nor anything in the element is wider than the window. */
async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const outside = await page.evaluate(() => {
    const root = document.documentElement;
    const inside = [...(document.querySelector('tasuke-academy')?.shadowRoot?.querySelectorAll<HTMLElement>('*') ?? [])];
    const wide = inside.filter((element) => element.getClientRects().length > 0 && element.getBoundingClientRect().right > root.clientWidth + 0.5);
    return { page: root.scrollWidth - root.clientWidth, wide: wide.map((element) => element.getAttribute('part') ?? element.tagName) };
  });
  expect(outside).toEqual({ page: 0, wide: [] });
}

test.describe('the exams of <tasuke-academy> (ADR-0170 §6)', () => {
  test('an article is completed by passing its exam, with the keyboard alone @critical', async ({ page }) => {
    await page.setViewportSize(phone);
    const academy = await openAcademy(page);
    await academy.getByRole('button', { name: ARTICLE_TITLE }).press('Enter');
    await expect(takeExam(academy)).toHaveAccessibleDescription(copy('academy.examAbout', { questions: copy('academy.manyQuestions', { count: '2' }), mark: '100' }));
    await expect(academy.getByRole('button', { name: copy('academy.complete') })).toHaveCount(0);
    await takeExam(academy).press('Enter');
    const title = titled(academy, `${copy('academy.examOf')} ${ARTICLE_TITLE}`);
    await expect(title).toBeFocused();
    await expect(title).toBeInViewport();

    // Nothing is chosen for them, and nothing is sent with a question unanswered.
    await expect(academy.getByRole('radio', { checked: true })).toHaveCount(0);
    await send(academy).press('Enter');
    const [first, second] = [academy.getByRole('group').nth(0), academy.getByRole('group').nth(1)];
    await expect(part(academy, 'exam-error')).toHaveText(copy('academy.unansweredCount', { count: '2' }));
    await expect(first.getByRole('radio').first()).toBeFocused();
    await expect(first.getByRole('radio').first()).toHaveAccessibleDescription(copy('academy.unanswered'));
    await page.keyboard.press('Space');
    await page.keyboard.press('Tab');
    await expect(second.getByRole('radio').first()).toBeFocused();
    await page.keyboard.press('Space');
    await expect(part(academy, 'exam-error')).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(send(academy)).toBeFocused();
    await expect(send(academy)).toHaveAccessibleDescription(copy('academy.examNote')); // said before anything is kept
    await page.keyboard.press('Enter');

    const result = academy.getByRole('heading', { level: 3, name: copy('academy.examFailed') });
    await expect(result).toBeFocused();
    await expect(result).toBeInViewport();
    await expect(part(academy, 'missed')).toHaveText(ARTICLE.questions.map(({ text }) => new RegExp(text.replace(/[?¿.]/g, '.'))));
    await page.keyboard.press('Tab');
    await expect(academy.getByRole('button', { name: copy('academy.tryAgain') })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(first.getByRole('radio').first()).toBeFocused();
    await expect(academy.getByRole('radio', { checked: true })).toHaveCount(0);

    await answer(academy, ARTICLE, true);
    await send(academy).press('Enter');
    await expect(academy.getByRole('heading', { level: 3, name: copy('academy.examPassed') })).toBeFocused();
    await academy.getByRole('button', { name: copy('academy.backTo', { place: ARTICLE_TITLE }) }).press('Enter');
    await expect(titled(academy, ARTICLE_TITLE)).toBeFocused();
    await expect(part(academy, 'completed')).toHaveText(/^Aprobado el \d{1,2} [a-z]{3} \d{4}\.$/);
    await part(academy, 'back').press('Enter');
    await expect(academy.getByRole('button', { name: ARTICLE_TITLE })).toContainText(copy('academy.completed'));
  });

  test('a path ends with its exam, whose questions lead to where they are reviewed', async ({ page }) => {
    const academy = await openAcademy(page);
    await part(academy, 'path-button').filter({ hasText: PATH_TITLE }).click();
    await expect(academy.getByRole('listitem')).toHaveCount(5);
    await part(academy, 'path-exam').click();
    await answer(academy, PATH, false);
    await send(academy).click();
    await expect(academy.getByRole('heading', { level: 3, name: copy('academy.examFailed') })).toBeFocused();
    await academy.getByRole('button', { name: `${copy('academy.reviewIn')} Trabajar sin conexión en la obra` }).click();
    await expect(titled(academy, 'Trabajar sin conexión en la obra')).toBeFocused();
    await part(academy, 'back').click();
    await expect(titled(academy, PATH_TITLE)).toBeVisible();

    await part(academy, 'path-exam').click();
    await academy.getByRole('button', { name: copy('academy.tryAgain') }).click();
    await answer(academy, PATH, true);
    await send(academy).click();
    await expect(academy.getByRole('heading', { level: 3, name: copy('academy.examPassed') })).toBeFocused();
    await part(academy, 'next').click(); // what is left of the path
    await expect(titled(academy, 'Instalar la aplicación en tu teléfono')).toBeFocused();
    await part(academy, 'back').click();
    await expect(part(academy, 'path-exam')).toContainText(copy('academy.passed'));
  });

  test('what was chosen stays while they look at the article again, and goes nowhere but to its correction', async ({ page }) => {
    const seen: string[] = [];
    page.on('request', (request) => seen.push(`${request.url()} ${new URL(request.url()).pathname.endsWith('/attempts') ? '' : (request.postData() ?? '')}`));
    const academy = await openAcademy(page);
    await academy.getByRole('button', { name: ARTICLE_TITLE }).click();
    await takeExam(academy).click();
    const chosen = academy.getByLabel(ARTICLE.questions[0]?.options[0] ?? '', { exact: true });
    await chosen.check();
    const value = await academy.evaluate((element) => element.shadowRoot?.querySelector('input:checked')?.getAttribute('name') ?? '');
    await part(academy, 'back').click();
    await expect(takeExam(academy)).toBeFocused();
    await takeExam(academy).click();
    await expect(chosen).toBeChecked();
    await expect(academy.getByRole('radio', { checked: true })).toHaveCount(1);
    expect(value).toMatch(/^0198f0c1-/);
    expect([...seen, page.url(), await academy.evaluate((element) => element.outerHTML), await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))].join('\n')).not.toContain(value);
  });

  test('says until when once no attempt is left', async ({ page }) => {
    const academy = await openAcademy(page);
    await academy.getByRole('button', { name: ARTICLE_TITLE }).click();
    await takeExam(academy).click();
    for (const attempt of [1, 2, 3]) {
      if (attempt > 1) await academy.getByRole('button', { name: copy('academy.tryAgain') }).click();
      await answer(academy, ARTICLE, false);
      await send(academy).click();
      await expect(academy.getByRole('heading', { level: 3, name: copy('academy.examFailed') })).toBeFocused();
    }
    await expect(part(academy, 'exam-wait')).toHaveText(/^Ya no te quedan intentos por ahora\. Tendrás otro el .+\.$/);
    await expect(academy.getByRole('button', { name: copy('academy.tryAgain') })).toHaveCount(0);
    await academy.getByRole('button', { name: copy('academy.reviewArticle') }).click();
    await expect(titled(academy, ARTICLE_TITLE)).toBeVisible();
  });

  for (const zoom of ['100%', '200%']) {
    test(`320 px wide, text at ${zoom}: the exam reflows without scrolling sideways`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      const academy = await openAcademy(page);
      await page.evaluate((size) => (document.documentElement.style.fontSize = size), zoom);
      await part(academy, 'path-button').filter({ hasText: PATH_TITLE }).click();
      await expect(part(academy, 'path-exam')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await part(academy, 'path-exam').click();
      await send(academy).click();
      await expect(part(academy, 'exam-error')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await answer(academy, PATH, false);
      await send(academy).click();
      await expect(part(academy, 'exam-result')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await academy.getByRole('button', { name: copy('academy.tryAgain') }).click();
      await answer(academy, PATH, true);
      await send(academy).click();
      await expect(part(academy, 'next')).toBeVisible();
      await expectNoSidewaysScroll(page);
    });
  }

  test('everything to press is at least 44 px tall', async ({ page }) => {
    await page.setViewportSize(phone);
    const academy = await openAcademy(page);
    const small = () => academy.evaluate((element) => [...(element.shadowRoot?.querySelectorAll('button, label') ?? [])].filter((target) => target.getBoundingClientRect().height < 44).map((target) => target.getAttribute('part')));
    await part(academy, 'path-button').filter({ hasText: PATH_TITLE }).click();
    await part(academy, 'path-exam').click();
    await expect(send(academy)).toBeVisible();
    expect(await small()).toEqual([]);
    await answer(academy, PATH, false);
    await send(academy).click();
    await expect(part(academy, 'review').first()).toBeVisible();
    expect(await small()).toEqual([]);
  });
});
