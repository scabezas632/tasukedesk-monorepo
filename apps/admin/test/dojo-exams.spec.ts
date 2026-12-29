import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type { CustomerExam, SaveExamRequest } from '@tasuke/sdk';
import { customerOf } from './support/customer';
import { dojoPersonOf } from './support/dojo';
import { message } from './support/messages';
import { picture } from './support/pictures';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';

/** ADR-0170 §6: an exam from its first question to whoever passes it, in an article and at the end of a course. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const part = (page: Page, name: string) => page.locator(`[data-part="${name}"]`);
const press = (page: Page, key: string) => page.getByRole('button', { name: message(key), exact: true }).click();
/** The question that is open. */
const question = (page: Page): Locator => part(page, 'exam-question');
const heading = (page: Page): Locator => page.getByRole('heading', { level: 1 });
const position = (number: number, count: number): string => message('dojo.exam.position', { number, count });
/** Opens a question from the index, by its place, or the rules. */
const openQuestion = (page: Page, number: number) => part(page, 'exam-row').nth(number - 1).click();
const openRules = (page: Page) => part(page, 'exam-rules-row').click();
/** The button of one question. */
const buttonOf = (page: Page, key: 'moveUp' | 'removeOf' | 'addOptionTo', number: number): Locator => page.getByRole('button', { name: message(`dojo.exam.${key}`, { number }), exact: true });
const writes = (page: Page, text: string) => question(page).getByLabel(message('dojo.exam.text'), { exact: true }).fill(text);
async function writeOption(page: Page, option: number, text: string): Promise<void> {
  await question(page).getByLabel(message('dojo.exam.option', { number: option }), { exact: true }).fill(text);
}
/** What has the focus is above the bar at the foot of the form, never behind it. */
async function expectFocusInSight(page: Page): Promise<void> {
  await expect
    .poll(async () => {
      const [focused, bar] = await Promise.all([page.locator(':focus').boundingBox(), part(page, 'exam-bar').boundingBox()]);
      return (bar?.y ?? 0) - (focused?.y ?? 0) - (focused?.height ?? 0);
    })
    .toBeGreaterThanOrEqual(0);
}
async function save(page: Page): Promise<void> {
  await press(page, 'common.save');
  await expect(part(page, 'exam-save-state')).toHaveText(message('dojo.article.saved'));
}

async function written(world: Workspace, title: string): Promise<string> {
  const { id, version } = await world.asAgent.articlesCreate({ productId: world.productId, title, summary: 'Los pasos, uno por uno.', text: 'Abre tu perfil.', topicIds: [world.topics.access], language: 'es' });
  await world.asAgent.articlesPublish(id, { expectedVersion: version });
  return id;
}
const trueOrFalse = (text: string, answer: boolean, reviewArticleId: string | null = null): SaveExamRequest['questions'][number] => ({ id: crypto.randomUUID(), kind: 'TRUE_FALSE', text, options: [], answer, reviewArticleId });
/** What somebody answers, by the text of each question: an option by its own text, or true or false. */
const answering = ({ number, attempt, questions }: CustomerExam, said: Record<string, string>) => ({
  number,
  attempt,
  answers: questions.map(({ id, text, options }) => ({ questionId: id, chosen: [options.find((option) => option.text === said[text])?.id ?? said[text] ?? ''] })),
});

test('an editor asks for an exam in an article, a customer misses it and then passes it, and the editor sees how it went @critical', async ({ page }) => {
  test.setTimeout(120_000);
  const world = await seedWorkspace();
  const id = await written(world, 'Invitar a tu equipo');
  await signIn(page, await dojoPersonOf(world, 'Bruno', 'EDITOR'), /\/dojo$/);
  await page.goto(`/dojo/articles/${id}`);
  const examTab = page.getByRole('tab', { name: message('dojo.article.tabs.exam'), exact: true });
  await examTab.click();
  await expect(part(page, 'exam-card')).toContainText(message('dojo.exam.card.none'));
  await picture(page, 'dojo-article-exam-none');
  await page.getByRole('link', { name: message('dojo.exam.card.create'), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/dojo/articles/${id}/exam$`));
  await expect(heading(page)).toHaveText(message('dojo.exam.rules'));
  await expect(page.getByRole('navigation', { name: message('dojo.exam.where'), exact: true })).toContainText('Invitar a tu equipo');
  await expect(page.getByRole('link', { name: message('shell.dojo.articles'), exact: true }).first()).toHaveAttribute('aria-current', 'page');
  await picture(page, 'dojo-exam-empty');

  await page.getByLabel(message('dojo.exam.enabled.article'), { exact: true }).check();
  await press(page, 'dojo.exam.add');
  await expect(question(page).getByLabel(message('dojo.exam.text'), { exact: true })).toBeFocused();
  await openRules(page);
  await expect(heading(page)).toBeFocused();
  await press(page, 'common.save');
  await expect(part(page, 'exam-error')).toHaveText(message('dojo.article.fixErrors'));
  await expect(question(page).getByLabel(message('dojo.exam.text'), { exact: true })).toBeFocused();
  await expect(part(page, 'exam-row')).toContainText(message('dojo.exam.faulty'));
  await picture(page, 'dojo-exam-errors');

  await writes(page, '¿Quién puede invitar a alguien?');
  await writeOption(page, 1, 'Cualquiera');
  await page.keyboard.press('Enter'); // on to the second
  await page.keyboard.type('Quien administra la cuenta');
  await page.keyboard.press('Enter'); // and a third one, that is new
  await page.keyboard.type('Nadie');
  await question(page).getByLabel(message('dojo.exam.right', { number: 2 }), { exact: true }).check();
  await press(page, 'dojo.exam.add');
  await writes(page, 'La invitación vence a los siete días.');
  await question(page).getByLabel(message('dojo.exam.kind'), { exact: true }).selectOption('TRUE_FALSE');
  await question(page).getByLabel(message('dojo.exam.true'), { exact: true }).check();
  await expect(part(page, 'exam-preview-option')).toHaveText([message('dojo.exam.true'), message('dojo.exam.false')]);
  await buttonOf(page, 'moveUp', 2).press('Enter');
  await expect(part(page, 'exam-moved')).toHaveText(message('dojo.exam.moved', { position: 1, count: 2 }));
  await expect(page.getByRole('button', { name: message('dojo.exam.moveDown', { number: 1 }), exact: true })).toBeFocused();
  await page.keyboard.press('Enter'); // the focus went up with it, and it goes back down
  await expect(heading(page)).toHaveText(position(2, 2));
  await openQuestion(page, 1);
  await expect(question(page).getByLabel(message('dojo.exam.text'), { exact: true })).toHaveValue('¿Quién puede invitar a alguien?');
  await openRules(page);
  await expect(part(page, 'exam-pass-mark')).toContainText(message('dojo.exam.needed', { needed: 2, count: 2 }));
  await save(page);
  await expect(part(page, 'exam-status')).toHaveText(message('common.stateTag.on'));
  await expect(part(page, 'exam-results')).toContainText(message('dojo.exam.results.none'));

  const customer = await customerOf(world, 'Ana Rojas');
  const missed = await customer.customerExamsAnswer(id, answering(await customer.customerExamsRead(id), { '¿Quién puede invitar a alguien?': 'Cualquiera', 'La invitación vence a los siete días.': 'TRUE' }));
  expect(missed.last).toMatchObject({ passed: false, right: 1, needed: 2 });
  expect((await customer.customerArticlesRead(id)).completion).toBeNull();
  const passed = await customer.customerExamsAnswer(id, answering(await customer.customerExamsRead(id), { '¿Quién puede invitar a alguien?': 'Quien administra la cuenta', 'La invitación vence a los siete días.': 'TRUE' }));
  expect(passed.last).toMatchObject({ passed: true });
  expect((await customer.customerArticlesRead(id)).completion).not.toBeNull();

  await page.reload();
  await expect(part(page, 'exam-fact')).toHaveText(message('dojo.exam.fact.single'));
  await expect(part(page, 'exam-row').first()).toContainText(message('dojo.exam.missedBy', { missed: 1, count: 1 }));
  await picture(page, 'dojo-exam');
  await openRules(page);
  await expect(part(page, 'exam-results')).toContainText(message('dojo.exam.results.answered', { count: 1 }, 1));
  await expect(part(page, 'completer')).toContainText('Ana Rojas');
  await expect(part(page, 'completer').getByRole('link')).toHaveCount(0); // who has only Dojo has no contacts
  await picture(page, 'dojo-exam-rules');

  await openQuestion(page, 1);
  await writes(page, '¿Quién invita?');
  await part(page, 'back').click();
  await page.getByRole('dialog').getByRole('button', { name: message('config.unsavedChanges.leave'), exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Invitar a tu equipo' })).toBeAttached();
  await examTab.click();
  await expect(part(page, 'exam-card')).toContainText(message('dojo.exam.card.summary', { count: 2, passMark: 80 }, 2));
  await picture(page, 'dojo-article-exam');
});

test('the exam of a course names where each question is reviewed, and says so when that article leaves the course @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  const [account, team] = [await written(world, 'Crear tu cuenta'), await written(world, 'Invitar a tu equipo')];
  const course = await world.asAgent.coursesCreate({ productId: world.productId, title: 'Primeros pasos', description: 'Lo del primer día.', articleIds: [account, team], certificate: false });
  await world.asAgent.coursesPublish(course.id, { expectedVersion: course.version });
  await signIn(page, world.agent);
  await page.goto(`/dojo/courses/${course.id}/exam`);
  await expect(page.getByRole('link', { name: message('shell.dojo.courses'), exact: true }).first()).toHaveAttribute('aria-current', 'page');
  await page.getByLabel(message('dojo.exam.enabled.course'), { exact: true }).check();
  await press(page, 'dojo.exam.add');
  await writes(page, 'La invitación vence a los siete días.');
  await question(page).getByLabel(message('dojo.exam.kind'), { exact: true }).selectOption('TRUE_FALSE');
  await question(page).getByLabel(message('dojo.exam.true'), { exact: true }).check();
  await press(page, 'common.save');
  await expect(part(page, 'exam-question-review')).toContainText(message('dojo.exam.reasons.review.REVIEW'));
  await question(page).getByLabel(message('dojo.exam.review'), { exact: true }).selectOption({ label: 'Invitar a tu equipo' });
  await expect(part(page, 'exam-open-article')).toHaveAttribute('href', `/dojo/articles/${team}`);
  await save(page);
  await picture(page, 'dojo-course-exam');

  const customer = await customerOf(world, 'Ana Rojas');
  for (const id of [account, team]) await customer.customerArticlesComplete(id, { number: 1 });
  expect((await customer.customerAcademyCourse(course.id)).finishedAt).toBeNull(); // its exam is left
  const { last } = await customer.customerExamsAnswer(course.id, answering(await customer.customerExamsRead(course.id), { 'La invitación vence a los siete días.': 'FALSE' }));
  expect(last?.missed).toMatchObject([{ article: { id: team, title: 'Invitar a tu equipo' } }]);
  await customer.customerExamsAnswer(course.id, answering(await customer.customerExamsRead(course.id), { 'La invitación vence a los siete días.': 'TRUE' }));
  expect((await customer.customerAcademyCourse(course.id)).finishedAt).not.toBeNull();

  await part(page, 'back').click();
  await expect(part(page, 'exam-card')).toContainText('1 pregunta, se aprueba con 1 correcta');
  await page.getByRole('button', { name: message('dojo.course.removeOf', { title: 'Invitar a tu equipo' }), exact: true }).click();
  await press(page, 'dojo.course.save');
  await expect(part(page, 'exam-unreviewed')).toHaveText(message('dojo.exam.card.unreviewed', { count: 1 }, 1));
  await picture(page, 'dojo-course-exam-unreviewed');
  await page.getByRole('link', { name: message('dojo.exam.card.open'), exact: true }).click();
  await expect(part(page, 'exam-question-review')).toContainText(message('dojo.exam.reasons.review.GONE'));
  await picture(page, 'dojo-exam-review-gone');
});

test('what has the focus is never behind the bar that stays at the foot of the form', async ({ page }) => {
  test.setTimeout(60_000);
  const world = await seedWorkspace();
  const id = await written(world, 'Invitar a tu equipo');
  await signIn(page, world.agent);
  await page.goto(`/dojo/articles/${id}/exam`);
  await expect(part(page, 'exam-save')).toBeInViewport();
  for (const height of [900, 844, 720, 640, 568]) {
    await page.setViewportSize({ width: 390, height });
    if (await part(page, 'exam-all').isVisible()) await part(page, 'exam-all').click();
    await press(page, 'dojo.exam.add');
    await expectFocusInSight(page);
    for (let option = 0; option < 4; option += 1) {
      await part(page, 'exam-option-add').last().press('Enter');
      await expectFocusInSight(page);
    }
    const scrolled = await page.evaluate(() => scrollY);
    await part(page, 'exam-save').focus();
    expect(await page.evaluate(() => scrollY)).toBe(scrolled); // the buttons of the bar are always in sight
  }
});

test('two people in one exam lose nothing of what either wrote', async ({ page }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  const id = await written(world, 'Invitar a tu equipo');
  const content: SaveExamRequest = { expectedVersion: 0, enabled: true, passMark: 80, attemptsPerDay: 3, shuffled: true, certificate: false, questions: [trueOrFalse('La invitación vence.', true)] };
  const { version } = await world.asAgent.examsSave('article', id, content);
  await signIn(page, await dojoPersonOf(world, 'Bruno', 'EDITOR'), /\/dojo$/);
  await page.goto(`/dojo/articles/${id}/exam`);
  await writes(page, 'La invitación vence a los siete días.');
  await world.asAgent.examsSave('article', id, { ...content, expectedVersion: version, questions: [...content.questions, trueOrFalse('Cualquiera puede invitar.', false)] });
  await press(page, 'common.save');
  await expect(part(page, 'exam-conflict')).toContainText(message('dojo.exam.conflict.title'));
  await part(page, 'exam-conflict').getByText(message('dojo.exam.conflict.see')).click();
  await expect(part(page, 'exam-conflict')).toContainText('Cualquiera puede invitar.');
  await picture(page, 'dojo-exam-conflict');
  await press(page, 'dojo.exam.conflict.keepMine');
  await expect(part(page, 'exam-save-state')).toHaveText(message('dojo.article.saved'));
  expect((await world.asAgent.examsRead('article', id)).questions.map(({ text }) => text)).toEqual(['La invitación vence a los siete días.']);
});

test('the three columns become steps on a small screen, and the question that is often missed is told apart', async ({ page }) => {
  test.setTimeout(150_000);
  const world = await seedWorkspace();
  const id = await written(world, 'Invitar a tu equipo');
  const questions = ['¿Cuándo se envía lo que registras sin señal?', '¿Quiénes pueden invitar a otras personas?', 'Conviene esperar a que diga «Guardado» antes de salir de Documentos.', 'La aplicación recuerda tu sesión aunque cambies de teléfono.'];
  await world.asAgent.examsSave('article', id, { expectedVersion: 0, enabled: true, passMark: 75, attemptsPerDay: 3, shuffled: false, certificate: false, questions: questions.map((text) => trueOrFalse(text, false)) });
  for (const [name, saidTo] of [['Ana Rojas', 'TRUE'], ['Luis Soto', 'TRUE'], ['Marta Díaz', 'FALSE']] as const) {
    const customer = await customerOf(world, name);
    const exam = await customer.customerExamsRead(id);
    await customer.customerExamsAnswer(id, answering(exam, Object.fromEntries(questions.map((text, at) => [text, at === 3 ? saidTo : 'FALSE']))));
  }
  await signIn(page, world.agent);
  await page.goto(`/dojo/articles/${id}/exam`);
  await expect(heading(page)).toHaveText(position(4, 4));
  await expect(part(page, 'exam-question-missed')).toContainText(message('dojo.exam.often.title', { missed: 2, count: 3 }));
  await picture(page, 'dojo-exam-often'); // the narrow ones show the index alone
  await page.setViewportSize({ width: 1100, height: 800 });
  await expect(part(page, 'exam-preview')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1100);
  if (process.env.E2E_SCREENSHOTS === '1') await page.screenshot({ path: '.impeccable/review/dojo-exam-often-middle.png', fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(part(page, 'exam-question')).toBeHidden();
  await openQuestion(page, 4);
  await expect(heading(page)).toHaveText(position(4, 4));
  await expect(heading(page)).toBeFocused();
  await expect(part(page, 'exam-index')).toBeHidden();
  await picture(page, 'dojo-exam-step');
  await page.setViewportSize({ width: 390, height: 844 });
  await part(page, 'exam-all').click();
  await expect(part(page, 'exam-row').nth(3)).toBeFocused();
});

test('an editor translates a course and its exam, and a customer who reads in English gets them once all of it is there @critical', async ({ page }) => {
  test.setTimeout(120_000);
  const world = await seedWorkspace();
  const account = await written(world, 'Crear tu cuenta');
  const course = await world.asAgent.coursesCreate({ productId: world.productId, title: 'Primeros pasos', description: 'Lo del primer día.', articleIds: [account], certificate: false });
  await world.asAgent.coursesPublish(course.id, { expectedVersion: course.version });
  const questions: SaveExamRequest['questions'] = [
    trueOrFalse('La invitación vence a los siete días.', true, account),
    { id: crypto.randomUUID(), kind: 'ONE', text: '¿Quién invita?', options: [{ id: crypto.randomUUID(), text: 'Quien administra la cuenta', right: true }, { id: crypto.randomUUID(), text: 'Cualquiera', right: false }], answer: null, reviewArticleId: account },
  ];
  await world.asAgent.examsSave('course', course.id, { expectedVersion: 0, enabled: true, passMark: 80, attemptsPerDay: 3, shuffled: false, certificate: false, questions });
  const customer = await customerOf(world, 'Ana Rojas');
  const inEnglish = async () => ({ course: await customer.customerAcademyCourse(course.id, { language: 'en' }), exam: await customer.customerExamsRead(course.id, { language: 'en' }) });
  const language = (name: string): Locator => part(page, 'language-tabs').getByRole('tab', { name });

  await signIn(page, await dojoPersonOf(world, 'Bruno', 'EDITOR'), /\/dojo$/);
  await page.goto(`/dojo/courses/${course.id}`);
  await language('English').click();
  await page.getByLabel(message('dojo.course.title'), { exact: true }).fill('First steps');
  await page.getByLabel(message('dojo.course.description'), { exact: true }).fill('What to do on the first day.');
  await picture(page, 'dojo-course-english');
  await press(page, 'dojo.course.save');
  await expect(part(page, 'course-save-state')).toHaveText(message('dojo.course.savedLive'));

  await page.goto(`/dojo/courses/${course.id}/exam`);
  await openQuestion(page, 1);
  await language('English').click();
  const words = page.locator('[data-part="exam-question-translation"]');
  await words.getByLabel(message('dojo.exam.text')).fill('The invitation expires after seven days.');
  await save(page);
  expect(await inEnglish()).toMatchObject({ course: { title: 'First steps', language: 'en' }, exam: { language: 'es' } }); // one question is left
  await openQuestion(page, 2);
  await words.getByLabel(message('dojo.exam.text')).fill('Who invites?');
  await picture(page, 'dojo-exam-english');
  await words.getByLabel(message('dojo.exam.option', { number: 1 })).fill('Whoever manages the account');
  await words.getByLabel(message('dojo.exam.option', { number: 2 })).fill('Anyone');
  await save(page);
  const { exam } = await inEnglish();
  expect(exam).toMatchObject({ language: 'en', number: 1, questions: [{ text: 'The invitation expires after seven days.' }, { text: 'Who invites?' }] });

  await language('Español').click();
  await writes(page, '¿Quién puede invitar?');
  await expect(part(page, 'language-tabs')).toContainText(message('dojo.languages.outdated'));
  await language('English').click();
  await expect(part(page, 'exam-translation-outdated')).toBeVisible();
  await picture(page, 'dojo-exam-outdated');
  await press(page, 'dojo.languages.confirm');
  await save(page);
  expect((await inEnglish()).exam.language).toBe('en');
  await page.goto('/dojo/courses');
  await expect(part(page, 'course-languages')).toHaveText('En español e inglés');
  await picture(page, 'dojo-courses-languages');
});
