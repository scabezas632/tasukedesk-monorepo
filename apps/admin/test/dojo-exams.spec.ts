import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type { CustomerExam, SaveExamRequest } from '@tasuke/sdk';
import { customerOf } from './support/customer';
import { dojoPersonOf } from './support/dojo';
import { message } from './support/messages';
import { picture } from './support/pictures';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';

/** ADR-0170 §6: an exam from its first question to whoever passes it, in an article and at the end of a path. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const part = (page: Page, name: string) => page.locator(`[data-part="${name}"]`);
const press = (page: Page, key: string) => page.getByRole('button', { name: message(key), exact: true }).click();
const question = (page: Page, number: number): Locator => page.getByRole('group', { name: message('dojo.exam.question', { number }), exact: true });
/** The button of one question. */
const buttonOf = (page: Page, key: 'moveUp' | 'removeOf' | 'addOptionTo', number: number): Locator => page.getByRole('button', { name: message(`dojo.exam.${key}`, { number }), exact: true });
const writes = (page: Page, number: number, text: string) => question(page, number).getByLabel(message('dojo.exam.text'), { exact: true }).fill(text);
async function writeOption(page: Page, number: number, option: number, text: string, right = false): Promise<void> {
  await question(page, number).getByLabel(message('dojo.exam.option', { number: option }), { exact: true }).fill(text);
  if (right) await question(page, number).getByLabel(message('dojo.exam.right', { number: option }), { exact: true }).check();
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
  await expect(part(page, 'exam-card')).toContainText(message('dojo.exam.card.none'));
  await picture(page, 'dojo-article-exam-none');
  await page.getByRole('link', { name: message('dojo.exam.card.create'), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/dojo/articles/${id}/exam$`));
  await expect(page.getByRole('heading', { level: 1, name: message('dojo.exam.title') })).toBeVisible();
  await expect(page.getByRole('link', { name: message('shell.dojo.articles'), exact: true })).toHaveAttribute('aria-current', 'page');
  await picture(page, 'dojo-exam-empty');

  await page.getByLabel(message('dojo.exam.enabled.article'), { exact: true }).check();
  await press(page, 'dojo.exam.add');
  await expect(question(page, 1).getByLabel(message('dojo.exam.text'), { exact: true })).toBeFocused();
  await press(page, 'common.save');
  await expect(part(page, 'exam-error')).toHaveText(message('dojo.article.fixErrors'));
  await expect(question(page, 1).getByLabel(message('dojo.exam.text'), { exact: true })).toBeFocused();
  await picture(page, 'dojo-exam-errors');

  await writes(page, 1, '¿Quién puede invitar a alguien?');
  await writeOption(page, 1, 1, 'Cualquiera');
  await page.keyboard.press('Enter'); // on to the second
  await page.keyboard.type('Quien administra la cuenta');
  await page.keyboard.press('Enter'); // and a third one, that is new
  await page.keyboard.type('Nadie');
  await question(page, 1).getByLabel(message('dojo.exam.right', { number: 2 }), { exact: true }).check();
  await press(page, 'dojo.exam.add');
  await writes(page, 2, 'La invitación vence a los siete días.');
  await question(page, 2).getByLabel(message('dojo.exam.kind'), { exact: true }).selectOption('TRUE_FALSE');
  await question(page, 2).getByLabel(message('dojo.exam.true'), { exact: true }).check();
  await buttonOf(page, 'moveUp', 2).press('Enter');
  await expect(part(page, 'exam-moved')).toHaveText(message('dojo.exam.moved', { position: 1, count: 2 }));
  await expect(page.getByRole('button', { name: message('dojo.exam.moveDown', { number: 1 }), exact: true })).toBeFocused();
  await page.keyboard.press('Enter'); // the focus went up with it, and it goes back down
  await expect(question(page, 1).getByLabel(message('dojo.exam.text'), { exact: true })).toHaveValue('¿Quién puede invitar a alguien?');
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
  await expect(part(page, 'exam-results')).toContainText(message('dojo.exam.results.answered', { count: 1 }, 1));
  await expect(question(page, 1)).toContainText(message('dojo.exam.missed', { missed: 1, count: 1 }));
  await expect(part(page, 'completer')).toContainText('Ana Rojas');
  await expect(part(page, 'completer').getByRole('link')).toHaveCount(0); // who has only Dojo has no contacts
  await picture(page, 'dojo-exam');

  await writes(page, 1, '¿Quién invita?');
  await part(page, 'back').click();
  await page.getByRole('dialog').getByRole('button', { name: message('config.unsavedChanges.leave'), exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Invitar a tu equipo' })).toBeVisible();
  await expect(part(page, 'exam-card')).toContainText(message('dojo.exam.card.summary', { count: 2, passMark: 80 }, 2));
  await picture(page, 'dojo-article-exam');
});

test('the exam of a path names where each question is reviewed, and says so when that article leaves the path @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  const [account, team] = [await written(world, 'Crear tu cuenta'), await written(world, 'Invitar a tu equipo')];
  const path = await world.asAgent.learningPathsCreate({ productId: world.productId, title: 'Primeros pasos', description: 'Lo del primer día.', articleIds: [account, team], certificate: false });
  await world.asAgent.learningPathsPublish(path.id, { expectedVersion: path.version });
  await signIn(page, world.agent);
  await page.goto(`/dojo/paths/${path.id}/exam`);
  await expect(page.getByRole('link', { name: message('shell.dojo.paths'), exact: true })).toHaveAttribute('aria-current', 'page');
  await page.getByLabel(message('dojo.exam.enabled.path'), { exact: true }).check();
  await press(page, 'dojo.exam.add');
  await writes(page, 1, 'La invitación vence a los siete días.');
  await question(page, 1).getByLabel(message('dojo.exam.kind'), { exact: true }).selectOption('TRUE_FALSE');
  await question(page, 1).getByLabel(message('dojo.exam.true'), { exact: true }).check();
  await press(page, 'common.save');
  await expect(part(page, 'exam-question-review')).toContainText(message('dojo.exam.reasons.review.REVIEW'));
  await question(page, 1).getByLabel(message('dojo.exam.review'), { exact: true }).selectOption({ label: 'Invitar a tu equipo' });
  await save(page);
  await picture(page, 'dojo-path-exam');

  const customer = await customerOf(world, 'Ana Rojas');
  for (const id of [account, team]) await customer.customerArticlesComplete(id, { number: 1 });
  expect((await customer.customerAcademyPath(path.id)).finishedAt).toBeNull(); // its exam is left
  const { last } = await customer.customerExamsAnswer(path.id, answering(await customer.customerExamsRead(path.id), { 'La invitación vence a los siete días.': 'FALSE' }));
  expect(last?.missed).toMatchObject([{ article: { id: team, title: 'Invitar a tu equipo' } }]);
  await customer.customerExamsAnswer(path.id, answering(await customer.customerExamsRead(path.id), { 'La invitación vence a los siete días.': 'TRUE' }));
  expect((await customer.customerAcademyPath(path.id)).finishedAt).not.toBeNull();

  await part(page, 'back').click();
  await expect(part(page, 'exam-card')).toContainText(message('dojo.exam.card.summary', { count: 1, passMark: 80 }, 1));
  await page.getByRole('button', { name: message('dojo.path.removeOf', { title: 'Invitar a tu equipo' }), exact: true }).click();
  await press(page, 'dojo.path.save');
  await expect(part(page, 'exam-unreviewed')).toHaveText(message('dojo.exam.card.unreviewed', { count: 1 }, 1));
  await picture(page, 'dojo-path-exam-unreviewed');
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
  for (const height of [900, 844, 720, 640, 568]) {
    await page.setViewportSize({ width: 390, height });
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
  await writes(page, 1, 'La invitación vence a los siete días.');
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
