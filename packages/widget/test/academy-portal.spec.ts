import { DEMO_ARTICLES, DEMO_COURSES, DEMO_EXAMS, DEMO_PICTURE } from '../dev/demo-articles.ts';
import type { DemoExam } from '../dev/demo-articles.ts';
import { DEFAULT_APPEARANCE } from '../dev/fake-api.ts';
import { expectNoSidewaysScroll, goTo, newcomer, openAcademy, part, phone, smallTargets, titled } from './support/academy.ts';
import { copy, expect, test } from './support/fixtures.ts';
import type { Locator, Page } from '@playwright/test';

const [EXAM] = DEMO_EXAMS as [DemoExam];
const [FIRST_STEPS, BUDGETS] = DEMO_COURSES.map(({ title }) => title) as [string, string];
const [FIRST, SECOND] = (DEMO_COURSES[1]?.articles ?? []).map((last) => DEMO_ARTICLES.find(({ id }) => id.endsWith(last))?.title ?? '') as [string, string];
const portal = (page: Page, customer = newcomer()): Promise<Locator> => openAcademy(page, '&layout=cover', customer);
const openCourse = async (academy: Locator, title: string): Promise<void> => {
  await goTo(academy, copy('academy.courses'));
  await part(academy, 'course-button').filter({ hasText: title }).press('Enter');
  await expect(titled(academy, title)).toBeFocused();
};
/** Where the text of the menu begins, and what is under it. */
const startOf = async (locator: Locator): Promise<number> => (await locator.boundingBox())?.x ?? NaN;
const endOf = async (locator: Locator): Promise<number> => {
  const box = await locator.boundingBox();
  return box === null ? NaN : box.x + box.width;
};
const UPLOAD = DEMO_ARTICLES.find(({ video }) => video !== null)?.title ?? '';
const boxOf = async (locator: Locator) => (await locator.boundingBox()) ?? { x: NaN, y: NaN, width: NaN, height: NaN };
const openUpload = async (academy: Locator): Promise<void> => {
  await openCourse(academy, FIRST_STEPS);
  await part(academy, 'article-button').filter({ hasText: UPLOAD }).press('Enter');
  await expect(titled(academy, UPLOAD)).toBeFocused();
};
/** What is written on something and its ground, as they are painted. */
const coloursOf = (locator: Locator): Promise<string[]> =>
  locator.evaluate((element) => {
    const { color, backgroundColor } = getComputedStyle(element);
    return [color, backgroundColor].map((painted) => `#${(painted.match(/\d+/g) ?? []).map((channel) => Number(channel).toString(16).padStart(2, '0')).join('')}`);
  });
const onwards = (academy: Locator) => part(academy, 'read-next').or(part(academy, 'complete'));

/** ADR-0176 §3: the academy as the whole page of a portal. */
test.describe('<tasuke-academy layout="cover">', () => {
  test('has its question, the search and the course to go on with in the first screen, on a phone too, and nothing beside the page (ADR-0186) @critical', async ({ page }) => {
    for (const viewport of [phone, { width: 1440, height: 900 }]) {
      await page.setViewportSize(viewport);
      const academy = await portal(page);
      for (const first of [titled(academy, copy('academy.homeTitle')), part(academy, 'search-field'), part(academy, 'next-step-button')]) await expect(first).toBeInViewport({ ratio: 1 });
      await goTo(academy, copy('academy.courses'));
      expect((await boxOf(part(academy, 'cover-main'))).width).toBe(viewport.width);
      await expectNoSidewaysScroll(page);
    }
  });

  test('says over a course what it is and how to go on, and under it every step, any of which opens (ADR-0186)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const academy = await portal(page);
    await openCourse(academy, FIRST_STEPS);
    await expect(part(academy, 'course-continue')).toBeInViewport({ ratio: 1 });
    const [steps, received] = [await boxOf(part(academy, 'course-articles')), await boxOf(part(academy, 'course-receives'))];
    expect(received.x).toBeGreaterThan(steps.x + steps.width);
    const fold = part(academy, 'content-section-button').first();
    const every = await part(academy, 'article-button').count();
    await fold.press('Enter');
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await expect(fold).toBeFocused();
    expect(await part(academy, 'article-button').count()).toBeLessThan(every);
    await fold.press('Enter');
    await expect(part(academy, 'article-button')).toHaveCount(every);
    await part(academy, 'back').press('Enter');
    await expect(titled(academy, copy('academy.courses'))).toBeFocused();
  });

  test('marks where to go on in the highlight of the brand, and only in the portal; without one, in the ink of its cover (ADR-0182 §1)', async ({ page }) => {
    const { headerBackground, headerInk, ink, surface } = DEFAULT_APPEARANCE.colors.light;
    const [highlight, highlightInk] = ['#ffc53d', '#111827'];
    /** The button of the home, which is on a card; that of the course, which is on the colour of the header; and the mark of its next step, on a card too. */
    const painted = async (academy: Locator): Promise<unknown> => {
      const seen = [await coloursOf(part(academy, 'next-step-button'))];
      await part(academy, 'cover-course').press('Enter');
      return [...seen, await coloursOf(part(academy, 'course-continue')), await coloursOf(academy.locator('.course-list [aria-current] .stage-mark'))];
    };
    expect(await painted(await portal(page))).toEqual([[surface, ink], [headerBackground, headerInk], [surface, ink]]);
    await page.route('**/v1/widget/appearance', (route) =>
      route.fulfill({ json: { ...DEFAULT_APPEARANCE, colors: { ...DEFAULT_APPEARANCE.colors, light: { ...DEFAULT_APPEARANCE.colors.light, highlight, highlightInk } } } }),
    );
    const academy = await portal(page);
    await expect(part(academy, 'next-step-button')).toHaveCSS('background-color', 'rgb(255, 197, 61)');
    expect(await painted(academy)).toEqual([[highlightInk, highlight], [highlightInk, highlight], [highlightInk, highlight]]);
    await expect(academy.locator('.course-list [aria-current] .stage-mark')).toHaveCSS('border-top-color', 'rgb(17, 24, 39)');
    const inside = await openAcademy(page, '', newcomer());
    expect(await inside.locator('.action').evaluateAll((all) => all.map((one) => getComputedStyle(one).backgroundColor))).not.toContain('rgb(255, 197, 61)');
  });

  test('shows the image that was uploaded for a course in the place of its drawing, which stays when it does not come (ADR-0182 §2)', async ({ page }) => {
    const [course, imageId] = [DEMO_COURSES[1]?.id ?? '', '0198f0c1-7b2e-7c3a-9d41-5a6e2f8bf0f0'];
    await page.route(/\/v1\/me\/academy(\?|$)/, async (route) => {
      const response = await route.fetch();
      const home = (await response.json()) as { courses: { id: string }[] };
      await route.fulfill({ response, json: { ...home, courses: home.courses.map((one) => (one.id === course ? { ...one, image: { kind: 'UPLOADED', imageId } } : one)) } });
    });
    const picture = async (academy: Locator) => {
      await goTo(academy, copy('academy.courses'));
      return part(academy, 'course-button').filter({ hasText: BUDGETS }).locator('.course-picture');
    };
    await page.route(`**/v1/me/courses/${course}/images/${imageId}`, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: DEMO_PICTURE }));
    const shown = await picture(await portal(page));
    await expect(shown).toHaveJSProperty('tagName', 'IMG');
    await expect(shown).toHaveJSProperty('complete', true);
    expect(await shown.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    const { width, height } = await boxOf(shown);
    expect(width / height).toBeCloseTo(16 / 9, 1); // whatever the image measures

    await page.route(`**/v1/me/courses/${course}/images/${imageId}`, (route) => route.fulfill({ status: 404, contentType: 'application/problem+json', body: '{"status":404,"code":"ARTICLE_IMAGE_NOT_FOUND"}' }));
    const drawn = await picture(await portal(page));
    await expect(drawn.locator('path').first()).toBeVisible();
    await expect(drawn).toHaveJSProperty('tagName', 'svg');
  });

  test('has the picture of each course whole over its words, and beside them in the stops of a path, on a phone too (ADR-0182 §2)', async ({ page }) => {
    for (const viewport of [{ width: 1440, height: 900 }, phone]) {
      await page.setViewportSize(viewport);
      const academy = await portal(page);
      await goTo(academy, copy('academy.courses'));
      const card = part(academy, 'course-button').filter({ hasText: BUDGETS });
      const [picture, whole] = [await boxOf(card.locator('.course-picture')), await boxOf(card)];
      expect(picture.width / picture.height).toBeCloseTo(16 / 9, 1);
      expect(Math.abs(picture.width - whole.width)).toBeLessThanOrEqual(1);
      await expectNoSidewaysScroll(page);

      await goTo(academy, copy('academy.learningPaths'));
      await part(academy, 'learning-path-button').first().press('Enter');
      const stop = part(academy, 'learning-path-course').first();
      const [beside, row] = [await boxOf(stop.locator('.course-picture')), await boxOf(stop)];
      expect(Math.abs(beside.height - row.height)).toBeLessThanOrEqual(1);
      expect(beside.width).toBeLessThan(row.width / 3);
      await expectNoSidewaysScroll(page);
    }
  });

  test('has a line around its button, for the keyboard, in the ink of what it is on', async ({ page }) => {
    const academy = await portal(page);
    await page.keyboard.press('Tab');
    for (const [name, line] of [['next-step-button', 'rgb(17, 24, 39)'], ['course-continue', 'rgb(255, 255, 255)']] as const) {
      const button = part(academy, name);
      await button.focus();
      await expect(button).toHaveCSS('outline-style', 'solid');
      await expect(button).toHaveCSS('outline-color', line);
      if (name === 'next-step-button') await part(academy, 'cover-course').press('Enter');
    }
  });

  for (const width of [1440, 1920]) {
    test(`has its questions over the one on screen alone, in line with it, at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const academy = await portal(page);
      await openCourse(academy, FIRST_STEPS);
      await part(academy, 'course-exam').press('Enter');
      const [option, question] = [part(academy, 'option').first(), academy.getByRole('heading', { level: 3, name: EXAM.questions[0]?.text ?? '', exact: true })];
      await expect(question).toBeVisible();
      await expect(part(academy, 'exam-steps')).toBeHidden();
      const over = await startOf(part(academy, 'cover-progress'));
      for (const under of [part(academy, 'question-place'), question, option]) expect(Math.abs((await startOf(under)) - over)).toBeLessThanOrEqual(1);
      expect(Math.abs((await endOf(part(academy, 'next-question'))) - (await endOf(option)))).toBeLessThanOrEqual(1);
      await expect(part(academy, 'exam-note')).toBeInViewport({ ratio: 1 });

      await part(academy, 'cover-step').nth(1).press('Enter');
      await expect(academy.getByRole('heading', { level: 3, name: EXAM.questions[1]?.text ?? '', exact: true })).toBeFocused();
      await part(academy, 'cover-back').press('Enter');
      await expect(titled(academy, FIRST_STEPS)).toBeVisible();
    });
  }

  test('goes back and on through a course, and ends in the page that says it is finished @critical', async ({ page }) => {
    const academy = await portal(page);
    await openCourse(academy, BUDGETS);
    await part(academy, 'course-continue').press('Enter');
    await expect(titled(academy, FIRST)).toBeFocused();
    await expect(part(academy, 'read-previous')).toHaveCount(0);
    await onwards(academy).press('Enter');
    await expect(titled(academy, SECOND)).toBeFocused();
    await part(academy, 'read-previous').press('Enter');
    await expect(titled(academy, FIRST)).toBeFocused();
    await onwards(academy).press('Enter');
    await expect(titled(academy, SECOND)).toBeFocused();
    await onwards(academy).press('Enter');
    const back = part(academy, 'to-course');
    if (await back.isVisible()) await back.press('Enter');
    const finished = titled(academy, copy('academy.finishedTitle', { course: BUDGETS }));
    await expect(finished).toBeFocused();
    await expect(part(academy, 'certificate-sheet')).toBeVisible();
    await expect(part(academy, 'other-courses').getByRole('heading', { level: 3 })).toHaveText(copy('academy.anotherCourse'));
    await part(academy, 'see-certificate').press('Enter');
    await expect(part(academy, 'certificate')).toBeVisible();
  });

  test('has in «Mi avance» the courses in progress, their paths and their certificates (ADR-0186)', async ({ page }) => {
    const academy = await portal(page);
    await goTo(academy, copy('academy.myProgress'));
    await expect(academy.getByText(copy('academy.nothingBegunTitle'))).toBeVisible();
    await openCourse(academy, BUDGETS);
    await part(academy, 'article-button').first().press('Enter');
    await expect(titled(academy, FIRST)).toBeFocused();
    await onwards(academy).press('Enter');
    await expect(titled(academy, SECOND)).toBeFocused();
    await goTo(academy, copy('academy.myProgress'));
    await expect(part(academy, 'course-in-progress')).toHaveCount(1);
    await expect(part(academy, 'certificate-item')).toContainText(copy('academy.oneStepLeft'));
    await expect(part(academy, 'path-in-progress').first()).toContainText(BUDGETS);
    await page.setViewportSize(phone);
    await expectNoSidewaysScroll(page);
    await part(academy, 'course-in-progress').getByRole('button', { name: copy('academy.courseContinue') }).press('Enter');
    await expect(titled(academy, SECOND)).toBeFocused();
  });

  test('has an address for each page, which a reload and the buttons of the browser follow (ADR-0188) @critical', async ({ page }) => {
    const academy = await openAcademy(page, '&layout=cover&addresses=1', newcomer());
    await openCourse(academy, BUDGETS);
    await expect(page).toHaveURL(/tasuke-page=courses&tasuke-course=[\da-f-]{36}$/);
    await part(academy, 'article-button').filter({ hasText: SECOND }).press('Enter');
    await expect(titled(academy, SECOND)).toBeFocused();
    await expect(page).toHaveURL(/tasuke-course=[\da-f-]{36}&tasuke-article=[\da-f-]{36}$/);
    await page.reload();
    await expect(titled(academy, SECOND)).toBeVisible();
    await expect(part(academy, 'course-strip')).toContainText(BUDGETS);
    await page.goBack();
    await expect(titled(academy, BUDGETS)).toBeVisible();
    await page.goBack();
    await expect(titled(academy, copy('academy.courses'))).toBeVisible();
    await page.goForward();
    await expect(titled(academy, BUDGETS)).toBeVisible();
    await goTo(academy, copy('academy.home'), copy('academy.homeTitle'));
    await part(academy, 'search-field').fill('presupuesto');
    await expect(part(academy, 'results')).toBeVisible();
    expect(page.url()).not.toMatch(/tasuke-|presupuesto/);
  });

  test('finds courses, articles with where they are, and the moment a video says it, which starts there (ADR-0187)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const academy = await portal(page);
    await part(academy, 'search-field').fill('presupuesto');
    await expect(titled(academy, copy('academy.foundResults', { count: '4', words: 'presupuesto' }))).toBeVisible();
    await expect(academy.getByRole('heading', { level: 3 })).toHaveText([copy('academy.foundCourse'), copy('academy.foundArticles')]);
    await expect(part(academy, 'found-courses').locator('mark')).toHaveText('Presupuestos');
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await expectNoSidewaysScroll(page);
      await expect(part(academy, 'article-button').first()).toBeInViewport();
    }
    const said = part(academy, 'article-button').last();
    await expect(said).toContainText('0:04');
    await said.press('Enter');
    const video = academy.locator('video');
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThanOrEqual(4);
    await part(academy, 'back').first().press('Enter');
    await expect(said).toBeFocused();
    await part(academy, 'see-topics').press('Enter');
    await expect(academy.getByRole('heading', { level: 3, name: copy('academy.answersByTopic') })).toBeFocused();
    await part(academy, 'topic-article').first().press('Enter');
    await expect(academy.getByRole('heading', { level: 2 })).toBeFocused();
  });

  test('leads somewhere else when a search finds nothing', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const academy = await portal(page);
    const field = part(academy, 'search-field');
    await expect(field).toHaveAttribute('placeholder', copy('academy.searchExample'));
    await field.fill('presupuesto conexión');
    await expect(titled(academy, copy('academy.noneWith', { words: 'presupuesto conexión' }))).toBeVisible();
    await expect(field).toBeFocused();
    await expect(academy.getByRole('heading', { level: 3 })).toHaveText([copy('academy.oneWord', { word: 'presupuesto' }), copy('academy.oneWord', { word: 'conexión' }), copy('academy.byTopic'), copy('academy.elsewhere')]);
    const help = page.locator('tasuke-academy > [slot="elsewhere"]');
    await expect(help).toBeVisible();
    expect((await boxOf(help)).height).toBeGreaterThanOrEqual(44);
    expect((await boxOf(part(academy, 'elsewhere'))).x).toBeGreaterThan((await boxOf(part(academy, 'topics'))).x);
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoSidewaysScroll(page);
    await part(academy, 'article-button').first().press('Enter');
    await part(academy, 'back').first().press('Enter');
    await expect(titled(academy, copy('academy.noneWith', { words: 'presupuesto conexión' }))).toBeVisible();
  });

  test('has an index of its parts beside a reading, which leads to each one and says where they are', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const academy = await portal(page);
    await openCourse(academy, FIRST_STEPS);
    await part(academy, 'article-button').nth(1).press('Enter');
    const [index, links, parts] = [part(academy, 'outline'), part(academy, 'outline-link'), academy.locator('.article-body h3')];
    await expect(index).toBeVisible();
    await expect(links).toHaveText(await parts.allTextContents());
    await expect(links.first()).toHaveAttribute('aria-current', 'true');
    const address = page.url();
    await links.last().press('Enter');
    await expect(parts.last()).toBeFocused();
    await expect(parts.last()).toBeInViewport();
    await expect(index).toBeInViewport();
    await expect(links.last()).toHaveAttribute('aria-current', 'true');
    expect(page.url()).toBe(address);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(index).toBeHidden();
    await expectNoSidewaysScroll(page);
  });

  test('has the course over a lesson and its content beside the video, and what it says in the other tab @critical', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const academy = await portal(page);
    await openUpload(academy);
    const [frame, content, script, line] = [academy.locator('.video-frame'), part(academy, 'course-content'), part(academy, 'article-video-script'), part(academy, 'article-video-line').nth(1)];
    const [courseTab, scriptTab] = [academy.getByRole('tab', { name: copy('academy.courseContent') }), academy.getByRole('tab', { name: copy('academy.videoSays') })];
    await expect(part(academy, 'course-strip')).toContainText(FIRST_STEPS);
    await expect(courseTab).toHaveAttribute('aria-selected', 'true');
    await expect(content.locator('[aria-current="step"]')).toContainText(UPLOAD);
    const [picture, side] = [await boxOf(frame), await boxOf(academy.locator('.video-side'))];
    expect(side.x).toBeGreaterThanOrEqual(picture.x + picture.width - 1);
    expect(Math.abs(side.height - picture.height)).toBeLessThanOrEqual(1);
    await expectNoSidewaysScroll(page);

    await courseTab.press('ArrowRight');
    await expect(scriptTab).toBeFocused();
    await expect(content).toBeHidden();
    await expect(script).toBeVisible();
    await line.press('Enter');
    await expect(line).toHaveAttribute('aria-current', 'true');
    expect(await academy.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0);

    // The strip stays while the page moves, and its name is the way back to the course.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(part(academy, 'course-strip')).toBeInViewport({ ratio: 1 });
    await part(academy, 'back').press('Enter');
    await expect(titled(academy, FIRST_STEPS)).toBeVisible();
  });

  for (const [name, size] of [['where there is room', { width: 1440, height: 900 }], ['on a phone', phone]] as const) {
    test(`keeps the size of the text and the way out behind the three dots of the corner, ${name}`, async ({ page }) => {
      await page.setViewportSize(size);
      const academy = await portal(page);
      const [dots, card] = [academy.getByRole('button', { name: copy('academy.options') }), part(academy, 'options')];
      const leave = page.getByRole('button', { name: 'Salir' });
      await expect(leave).toBeHidden();
      await dots.click();
      await expect(leave).toBeInViewport({ ratio: 1 });
      await part(academy, 'text-size-larger').click();
      await expect(part(academy, 'text-size-value')).toContainText('115');
      await expect(card).toBeVisible();
      expect(await smallTargets(academy, 'button')).toEqual([]);
      await expectNoSidewaysScroll(page);
      await page.mouse.click(8, size.height / 2); // beside it: on a phone it covers the question of the page
      await expect(card).toBeHidden();
      await dots.press('Enter');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Escape');
      await expect(card).toBeHidden();
      await expect(dots).toBeFocused();
    });
  }

  test('goes to the home from the name of the academy, whatever is open', async ({ page }) => {
    const academy = await portal(page);
    await openUpload(academy);
    const brand = part(academy, 'cover-home');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible(); // it is still a heading
    await brand.click();
    await expect(titled(academy, copy('academy.homeTitle'))).toBeFocused();
    await expect(page).not.toHaveURL(/tasuke-/);
  });

  test('leads from a lesson to the screen it explains, in another tab (ADR-0189)', async ({ page, context }) => {
    await context.route('https://example.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Documentos</title>' }));
    const academy = await portal(page);
    await openUpload(academy);
    const link = part(academy, 'screen-link');
    await expect(link).toHaveAccessibleName(`${copy('academy.openScreen', { screen: 'Documentos' })} ${copy('academy.inAnotherTab')}`);
    const [tab] = await Promise.all([context.waitForEvent('page'), link.press('Enter')]);
    await expect(tab).toHaveURL('https://example.com/documentos');
    expect(await tab.evaluate(() => ({ opened: window.opener !== null, from: document.referrer }))).toEqual({ opened: false, from: '' });
    await expect(titled(academy, UPLOAD)).toBeVisible();
  });

  test('gives the video the place of what is beside it, and keeps it so @critical', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const academy = await portal(page);
    await openUpload(academy);
    const [frame, foot] = [academy.locator('.video-frame'), part(academy, 'read-actions')];
    const [side, expand, bar] = [academy.locator('.video-side'), part(academy, 'article-video-expand'), part(academy, 'article-video-controls')];
    const { width } = await boxOf(frame);
    await part(academy, 'article-video-play').click();
    await expect(expand).toHaveAccessibleName(copy('academy.expandVideo'));
    await expand.press('Enter');
    await expect(side).toBeHidden();
    await expect(expand).toBeFocused();
    await expect(expand).toHaveAccessibleName(copy('academy.reduceVideo'));
    await expect(part(academy, 'course-strip')).toBeVisible();
    expect((await boxOf(frame)).width).toBeGreaterThan(width * 1.3);
    // Its controls are over the foot of the page, wherever the page was.
    const inSight = async (): Promise<boolean> => {
      const [keys, end] = [await boxOf(bar), await boxOf(foot)];
      return keys.y > 0 && keys.y + keys.height <= end.y;
    };
    await expect.poll(inSight).toBe(true);
    await expectNoSidewaysScroll(page);

    // The next time too, and with a foot as tall as the largest text makes it.
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.evaluate(() => localStorage.setItem('tasuke.widget.text-size', '150'));
    await page.reload();
    await expect(academy.locator('h2').first()).toBeVisible();
    await openUpload(academy);
    await expect(side).toBeAttached();
    await expect(side).toBeHidden();
    await part(academy, 'article-video-play').click();
    await expect.poll(inSight).toBe(true);
    await expand.press('Enter');
    await expect(side).toBeVisible();
    await expand.press('Enter');
    await expect(side).toBeHidden();
    await expect.poll(inSight).toBe(true);

    await page.setViewportSize(phone);
    await expect(side).toBeVisible();
    await expect(expand).toBeHidden();
  });

  test('has one line over a lesson and one under it on a phone, and the pages of the menu at the foot of the others (ADR-0186) @critical', async ({ page }) => {
    await page.setViewportSize(phone);
    const academy = await portal(page);
    const [tabs, strip, foot, steps, sheet] = ['page-tabs', 'course-strip', 'read-actions', 'steps-button', 'steps-sheet'].map((name) => part(academy, name)) as [Locator, Locator, Locator, Locator, Locator];
    const ends = async (locator: Locator): Promise<number> => (await boxOf(locator)).y + (await boxOf(locator)).height;
    expect(await ends(tabs)).toBe(phone.height);
    expect(await smallTargets(academy)).toEqual([]);
    await openCourse(academy, FIRST_STEPS);
    await expect(part(academy, 'page-tab').and(academy.locator('[aria-current]'))).toHaveText(copy('academy.courses'));

    await part(academy, 'article-button').nth(1).press('Enter');
    await expect(strip).toBeVisible();
    await expect(tabs).toBeHidden();
    await expect(part(academy, 'cover-brand')).toBeHidden();
    expect((await boxOf(strip)).height + (await boxOf(foot)).height).toBeLessThanOrEqual(124);
    expect([(await boxOf(strip)).y, await ends(foot)]).toEqual([0, phone.height]);
    await expect(part(academy, 'complete-note-over')).toBeVisible(); // before anybody completes it
    await expect(part(academy, 'complete-note')).toBeHidden();
    await expect(part(academy, 'complete')).toHaveAccessibleDescription(copy('academy.completeNote'));

    await steps.press('Enter');
    await expect(sheet).toBeInViewport({ ratio: 1 });
    await expect(part(sheet, 'text-size')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(steps).toBeFocused();
    await steps.press('Enter');
    await part(sheet, 'content-step').filter({ hasText: UPLOAD }).press('Enter');
    await expect(titled(academy, UPLOAD)).toBeFocused();
    await expect(sheet).toBeHidden();
    await expectNoSidewaysScroll(page);
  });

  test('has the content of the course under the video on a phone, in a list that moves on its own', async ({ page }) => {
    await page.setViewportSize(phone);
    const academy = await portal(page);
    await openUpload(academy);
    const [picture, words] = [await boxOf(academy.locator('.video-frame')), await boxOf(academy.locator('.video-side'))];
    expect(words.y).toBeGreaterThanOrEqual(picture.y + picture.height - 1);
    expect(words.height).toBeLessThan(phone.height / 2);
    await expectNoSidewaysScroll(page);
    expect(await smallTargets(academy, 'button')).toEqual([]);
  });

  for (const [name, size, text] of [['the narrowest phone, with the largest text', { width: 320, height: 640 }, '150'], ['a tablet', { width: 820, height: 1180 }, '100'], ['a small window, with the largest text', { width: 1024, height: 768 }, '150']] as const) {
    test(`fits in ${name}, page by page, with room to press everything`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.addInitScript((value) => localStorage.setItem('tasuke.widget.text-size', value), text);
      const academy = await portal(page);
      const fits = async (): Promise<void> => {
        await expectNoSidewaysScroll(page);
        expect(await smallTargets(academy, 'button')).toEqual([]);
      };
      await fits();
      await goTo(academy, copy('academy.learningPaths'));
      await part(academy, 'learning-path-button').first().press('Enter');
      await expect(part(academy, 'learning-path-continue')).toBeVisible();
      await fits();
      await goTo(academy, copy('academy.courses'));
      await fits();
      await openCourse(academy, FIRST_STEPS);
      await fits();
      await part(academy, 'course-exam').press('Enter');
      await expect(part(academy, 'option').first()).toBeVisible();
      await fits();
      await part(academy, 'back').filter({ visible: true }).press('Enter'); // an exam has its own bars there
      await goTo(academy, copy('academy.home'), copy('academy.homeTitle'));
      await openCourse(academy, BUDGETS);
      await part(academy, 'course-continue').press('Enter');
      await expect(titled(academy, FIRST)).toBeFocused();
      await onwards(academy).press('Enter');
      await expect(titled(academy, SECOND)).toBeFocused();
      await expect(part(academy, 'read-previous')).toBeVisible();
      await fits();
      await onwards(academy).press('Enter');
      const back = part(academy, 'to-course');
      if (await back.isVisible()) await back.press('Enter');
      await expect(titled(academy, copy('academy.finishedTitle', { course: BUDGETS }))).toBeVisible();
      await fits();
    });
  }
});
