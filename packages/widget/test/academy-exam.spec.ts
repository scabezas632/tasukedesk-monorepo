import { DEMO_ARTICLES, DEMO_EXAMS, DEMO_COURSES } from '../dev/demo-articles.ts';
import type { DemoExam } from '../dev/demo-articles.ts';
import { answer, expectNoSidewaysScroll, goTo, newcomer, openAcademy, part, phone, smallTargets, titled, withLongExam } from './support/academy.ts';
import { copy, expect, test } from './support/fixtures.ts';
import type { Locator } from '@playwright/test';

const [COURSE, ARTICLE] = DEMO_EXAMS as [DemoExam, DemoExam];
const COURSE_TITLE = DEMO_COURSES.find(({ id }) => id === COURSE.of)?.title ?? '';
const ARTICLE_TITLE = DEMO_ARTICLES.find(({ id }) => id === ARTICLE.of)?.title ?? '';

const takeExam = (academy: Locator) => academy.getByRole('button', { name: copy('academy.takeExam'), exact: true });
const next = (academy: Locator) => part(academy, 'next-question');
const send = (academy: Locator) => academy.getByRole('button', { name: copy('academy.sendAnswers') });
const again = (academy: Locator) => academy.getByRole('button', { name: copy('academy.tryAgain') });
/** The title of the question on screen, or of what they answered. */
const asked = (academy: Locator, name: string) => academy.getByRole('heading', { level: 3, name, exact: true });
const passed = (academy: Locator) => titled(academy, copy('academy.examPassed'));
/** How the last attempt went, so many right answers from passing. */
const away = (academy: Locator, count: number) => titled(academy, count === 1 ? copy('academy.oneAway') : copy('academy.manyAway', { count: String(count) }));
/** To the article with an exam, through its topic, and to the course that ends with one. */
async function openArticle(academy: Locator): Promise<void> {
  await goTo(academy, 'Facturación');
  await academy.getByRole('button', { name: ARTICLE_TITLE }).press('Enter');
}
async function openCourse(academy: Locator): Promise<void> {
  await goTo(academy, copy('academy.courses'));
  await part(academy, 'course-button').filter({ hasText: COURSE_TITLE }).press('Enter');
}

test.describe('the exams of <tasuke-academy> (ADR-0170 §6)', () => {
  test('an article is completed by passing its exam, with the keyboard alone @critical', async ({ page }) => {
    await page.setViewportSize(phone);
    const academy = await openAcademy(page, '', newcomer());
    const [first, second] = ARTICLE.questions.map(({ text }) => text) as [string, string];
    await openArticle(academy);
    await expect(takeExam(academy)).toHaveAccessibleDescription(`${copy('academy.examAbout', { questions: copy('academy.manyQuestions', { count: '2' }), mark: '100' })} ${copy('academy.examCertificate')}`);
    await expect(academy.getByRole('button', { name: copy('academy.complete') })).toHaveCount(0);
    await takeExam(academy).press('Enter');
    await expect(titled(academy, `${copy('academy.examOf')} ${ARTICLE_TITLE}`)).toBeFocused();
    await expect(asked(academy, first)).toBeInViewport();
    await expect(asked(academy, first)).toHaveAccessibleDescription(copy('academy.questionPlace', { place: '1', count: '2' }));
    await expect(academy.getByRole('group').and(academy.locator('fieldset'))).toHaveAccessibleName(`${copy('academy.questionPlace', { place: '1', count: '2' })} ${first}`);

    // Nothing is chosen for them, and Enter goes on from an answer. Nobody has to answer to go on.
    await expect(academy.getByRole('radio', { checked: true })).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(academy.getByRole('radio').first()).toBeFocused();
    await page.keyboard.press('Space');
    await page.keyboard.press('Enter');
    await expect(asked(academy, second)).toBeFocused();
    await expect(academy.getByRole('radio', { checked: true })).toHaveCount(0);
    for (const to of [academy.getByRole('radio').first(), part(academy, 'previous-question'), next(academy)]) {
      await page.keyboard.press('Tab');
      await expect(to).toBeFocused();
    }
    await page.keyboard.press('Enter');

    // What they answered is said before it is sent, and nothing is sent with a question unanswered.
    await expect(asked(academy, copy('academy.checkTitle'))).toBeFocused();
    await expect(asked(academy, copy('academy.checkTitle'))).toHaveAccessibleDescription(copy('academy.answeredCount', { answered: '1', count: '2' }));
    await send(academy).press('Enter');
    await expect(part(academy, 'exam-error')).toHaveText(copy('academy.unansweredCount', { count: '1' }));
    await expect(part(academy, 'answer').last()).toBeFocused();
    await expect(part(academy, 'answer').last()).toContainText(copy('academy.unanswered'));
    await page.keyboard.press('Enter');
    await expect(asked(academy, second)).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Space');
    await page.keyboard.press('Enter');
    await expect(asked(academy, copy('academy.checkTitle'))).toBeFocused();
    await expect(send(academy)).toHaveAccessibleDescription(copy('academy.examNote')); // said before anything is kept
    await send(academy).press('Enter');

    await expect(away(academy, 2)).toBeFocused();
    await expect(away(academy, 2)).toBeInViewport();
    await expect(part(academy, 'missed')).toHaveText([first, second]);
    await page.keyboard.press('Tab');
    await expect(academy.getByRole('button', { name: `${copy('academy.openToReview')} ${copy('academy.reviewOf', { title: ARTICLE_TITLE })}` })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(again(academy)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(asked(academy, first)).toBeFocused();
    await expect(academy.getByRole('radio', { checked: true })).toHaveCount(0);

    await answer(academy, ARTICLE, true);
    await send(academy).press('Enter');
    await expect(passed(academy)).toBeFocused();
    await part(academy, 'back').press('Enter');
    await expect(titled(academy, ARTICLE_TITLE)).toBeFocused();
    await expect(part(academy, 'completed')).toHaveText(/^Aprobado el \d{1,2} [a-z]{3} \d{4}\.$/);
    await part(academy, 'back').press('Enter');
    await expect(academy.getByRole('button', { name: ARTICLE_TITLE })).toContainText(copy('academy.completed'));
  });

  test('a course ends with its exam, and what was missed becomes the steps to review', async ({ page }) => {
    const academy = await openAcademy(page, '', newcomer());
    await openCourse(academy);
    await expect(part(academy, 'course-articles').getByRole('listitem')).toHaveCount(6); // four articles, the exam and the certificate
    await part(academy, 'course-exam').click();
    await answer(academy, COURSE, false);
    await send(academy).click();
    await expect(away(academy, 3)).toBeFocused();
    const plan = part(academy, 'exam-result').getByRole('list').first();
    await expect(plan.getByRole('heading', { level: 3 })).toHaveText([/Trabajar sin conexión en la obra/, /Recuperar el acceso/, /Subir el libro de obra/, copy('academy.takeAgain')]);
    await expect(plan.getByRole('listitem').filter({ hasText: 'Recuperar el acceso' }).locator('[part~="missed"]')).toHaveCount(2); // both are reviewed in it
    await academy.getByRole('button', { name: `${copy('academy.openToReview')} ${copy('academy.reviewOf', { title: 'Trabajar sin conexión en la obra' })}` }).click();
    await expect(titled(academy, 'Trabajar sin conexión en la obra')).toBeFocused();
    await part(academy, 'back').click();
    await expect(titled(academy, COURSE_TITLE)).toBeVisible();

    await part(academy, 'course-exam').click();
    await expect(away(academy, 3)).toBeFocused();
    await again(academy).click(); // nothing blocks it
    await answer(academy, COURSE, true);
    await send(academy).click();
    await expect(passed(academy)).toBeFocused();
    await part(academy, 'next').click(); // what is left of the course
    await expect(titled(academy, 'Instalar la aplicación en tu teléfono')).toBeFocused();
    await part(academy, 'back').click();
    await expect(part(academy, 'course-exam')).toContainText(copy('academy.passed'));
  });

  test('one question at a time, with all of them beside it and nothing sent before it is looked over', async ({ page }) => {
    const academy = await openAcademy(page, '', newcomer());
    const texts = COURSE.questions.map(({ text }) => text) as [string, string, string, string];
    await openCourse(academy);
    await part(academy, 'course-exam').click();
    const steps = part(academy, 'exam-step');
    await expect(steps).toHaveCount(5); // and what sends it
    await expect(steps.first()).toHaveAttribute('aria-current', 'step');
    await academy.getByLabel('Al cerrar la obra', { exact: true }).check();
    await next(academy).dblclick(); // counts once, and answers nothing of what it brings
    await expect(asked(academy, texts[1])).toBeVisible();
    await expect(academy.getByRole('checkbox')).toHaveCount(3);
    await expect(academy.getByRole('checkbox', { checked: true })).toHaveCount(0);
    await expect(steps.first()).toHaveAccessibleName(copy('academy.questionAnswered', { place: '1' }));
    await steps.nth(3).click();
    await expect(asked(academy, texts[3])).toBeFocused();
    await next(academy).click();
    await expect(asked(academy, copy('academy.checkTitle'))).toBeFocused();
    await expect(part(academy, 'answer')).toHaveCount(4);
    await part(academy, 'answer').first().click();
    await expect(academy.getByLabel('Al cerrar la obra', { exact: true })).toBeChecked();
    await academy.getByLabel('Solo, cuando el teléfono vuelve a tener señal', { exact: true }).check();
    await next(academy).click();
    await expect(asked(academy, copy('academy.checkTitle'))).toBeFocused(); // back to where it was put right from
    await expect(part(academy, 'answer').first()).toContainText('Solo, cuando el teléfono vuelve a tener señal');
    await academy.getByRole('button', { name: copy('academy.title'), exact: true }).click();
    await expect(titled(academy, copy('academy.homeTitle'))).toBeFocused();
  });

  test('a long exam keeps the question they are in, and what sends it, in sight in its list', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await withLongExam(page);
    const academy = await openAcademy(page, '', newcomer());
    await openArticle(academy);
    await takeExam(academy).click();
    const steps = part(academy, 'exam-step');
    await expect(steps).toHaveCount(41);
    await expect(steps.last()).toBeInViewport({ ratio: 1 });
    await expect(steps.nth(30)).not.toBeInViewport();
    await steps.nth(30).press('Enter');
    await expect(asked(academy, 'Pregunta larga 31')).toBeFocused();
    await expect(steps.nth(30)).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => window.scrollY)).toBe(0); // the list moves, not the page
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 720 });
      await expectNoSidewaysScroll(page);
    }
  });

  test('on a phone its buttons stay at the foot of the window, over nothing that takes the focus, and «Ayuda» never covers them @critical', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 480 });
    await page.goto(`/demo/academy.html?customer=${newcomer()}`);
    const academy = page.locator('tasuke-academy');
    await expect(part(academy, 'topic-button').first()).toBeVisible();
    await openCourse(academy);
    await part(academy, 'course-exam').press('Enter');
    const [bar, pill] = [academy.locator('.exam-moves'), page.locator('tasuke-launcher [part~="launcher-button"]')];
    await expect(bar).toBeInViewport({ ratio: 1 });
    await expect
      .poll(async () => {
        const [above, below] = [await pill.boundingBox(), await bar.boundingBox()];
        return above !== null && below !== null && above.y + above.height <= below.y;
      })
      .toBe(true);
    for (let presses = 0; presses < 8; presses += 1) {
      await page.keyboard.press('Tab');
      const hidden = await academy.evaluate((element) => {
        const [focused, moves] = [element.shadowRoot?.activeElement, element.shadowRoot?.querySelector('.exam-moves')];
        return focused != null && moves != null && !moves.contains(focused) && focused.getBoundingClientRect().bottom > moves.getBoundingClientRect().top + 0.5;
      });
      expect(hidden).toBe(false);
    }
    await part(academy, 'back').press('Enter'); // they go with the exam, and the button comes back down
    await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--_tasuke-bottom-bar'))).toBe('');
  });

  test('what was chosen stays while they look at the article again, and goes nowhere but to its correction', async ({ page }) => {
    const seen: string[] = [];
    page.on('request', (request) => seen.push(`${request.url()} ${new URL(request.url()).pathname.endsWith('/attempts') ? '' : (request.postData() ?? '')}`));
    const academy = await openAcademy(page, '', newcomer());
    await openArticle(academy);
    await takeExam(academy).click();
    const chosen = academy.getByLabel(ARTICLE.questions[0]?.options[0] ?? '', { exact: true });
    await chosen.check();
    const value = await academy.evaluate((element) => element.shadowRoot?.querySelector('input:checked')?.getAttribute('name') ?? '');
    await part(academy, 'back').click();
    await expect(takeExam(academy)).toBeFocused();
    await takeExam(academy).click();
    await expect(asked(academy, ARTICLE.questions[1]?.text ?? '')).toBeVisible(); // the first one without an answer
    await expect(academy.getByRole('radio', { checked: true })).toHaveCount(0);
    await part(academy, 'previous-question').click();
    await expect(chosen).toBeChecked();
    expect(value).toMatch(/^0198f0c1-/);
    expect([...seen, page.url(), await academy.evaluate((element) => element.outerHTML), await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))].join('\n')).not.toContain(value);
  });

  test('says until when once no attempt is left', async ({ page }) => {
    const academy = await openAcademy(page, '', newcomer());
    await openArticle(academy);
    await takeExam(academy).click();
    for (const attempt of [1, 2, 3]) {
      if (attempt > 1) await again(academy).click();
      await answer(academy, ARTICLE, false);
      await send(academy).click();
      await expect(away(academy, 2)).toBeFocused();
    }
    await expect(part(academy, 'exam-score')).toContainText(copy('academy.noAttempts'));
    await expect(part(academy, 'exam-wait')).toHaveText(/^Tendrás otro intento el .+\.$/);
    await expect(again(academy)).toHaveCount(0);
    await part(academy, 'review').click();
    await expect(titled(academy, ARTICLE_TITLE)).toBeVisible();
  });

  for (const zoom of ['100%', '200%']) {
    test(`320 px wide, text at ${zoom}: the exam reflows without scrolling sideways`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      const academy = await openAcademy(page, '', newcomer());
      await page.evaluate((size) => (document.documentElement.style.fontSize = size), zoom);
      await openCourse(academy);
      await expect(part(academy, 'course-exam')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await part(academy, 'course-exam').click();
      for (const { text } of COURSE.questions) {
        await expect(asked(academy, text)).toBeVisible();
        await expectNoSidewaysScroll(page);
        await next(academy).click();
      }
      await send(academy).click();
      await expect(part(academy, 'exam-error')).toBeVisible();
      await expectNoSidewaysScroll(page);
      for (const { text } of [...COURSE.questions].reverse()) {
        await part(academy, 'previous-question').click();
        await expect(asked(academy, text)).toBeVisible();
      }
      await answer(academy, COURSE, false);
      await expectNoSidewaysScroll(page);
      await send(academy).click();
      await expect(part(academy, 'exam-result')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await again(academy).click();
      await answer(academy, COURSE, true);
      await send(academy).click();
      await expect(part(academy, 'next')).toBeVisible();
      await expectNoSidewaysScroll(page);
    });
  }

  for (const [where, viewport] of [['a phone', phone], ['a wide page', { width: 1280, height: 800 }]] as const) {
    test(`everything to press is at least 44 px tall, on ${where}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const academy = await openAcademy(page, '', newcomer());
      await openCourse(academy);
      await part(academy, 'course-exam').click();
      await expect(next(academy)).toBeVisible();
      expect(await smallTargets(academy, 'button, label')).toEqual([]);
      await answer(academy, COURSE, false);
      expect(await smallTargets(academy, 'button, label')).toEqual([]);
      await send(academy).click();
      await expect(part(academy, 'review').first()).toBeVisible();
      expect(await smallTargets(academy, 'button, label')).toEqual([]);
    });
  }
});
