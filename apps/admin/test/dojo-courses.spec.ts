import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { customerOf } from './support/customer';
import { dojoPersonOf } from './support/dojo';
import { message } from './support/messages';
import { picture } from './support/pictures';
import { png } from './support/png';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';

/** ADR-0170 §5: a course from its first draft to whoever completes it, and what a change of one of its articles tells them. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const part = (page: Page, name: string) => page.locator(`[data-part="${name}"]`);
const press = (page: Page, key: string) => page.getByRole('button', { name: message(key), exact: true }).click();
/** The button of one article of the course, or of those that can join it. */
const buttonOf = (page: Page, key: 'moveUp' | 'removeOf' | 'addOf', title: string): Locator => page.getByRole('button', { name: message(`dojo.course.${key}`, { title }), exact: true });
/** Opens the search after the last article and picks one. */
async function add(page: Page, title: string): Promise<void> {
  await part(page, 'course-insert').last().click();
  await buttonOf(page, 'addOf', title).click();
}

async function written(world: Workspace, title: string, publish = true): Promise<string> {
  const { id, version } = await world.asAgent.articlesCreate({ productId: world.productId, title, summary: 'Los pasos, uno por uno.', text: 'Abre tu perfil.', topicIds: [world.topics.access], language: 'es' });
  if (publish) await world.asAgent.articlesPublish(id, { expectedVersion: version });
  return id;
}

test('an editor builds a course, a customer completes it and the editor sees who did @critical', async ({ page }) => {
  test.setTimeout(120_000);
  const world = await seedWorkspace();
  await written(world, 'Crear tu cuenta');
  await written(world, 'Invitar a tu equipo');
  await written(world, 'Leer tu primera factura', false);
  await signIn(page, await dojoPersonOf(world, 'Bruno', 'EDITOR'), /\/dojo$/);
  await page.getByRole('link', { name: message('shell.dojo.courses'), exact: true }).click();
  await expect(page.getByText(message('dojo.courses.empty.title'))).toBeVisible();
  await picture(page, 'dojo-courses-empty');

  await press(page, 'dojo.courses.add');
  await page.getByLabel(message('dojo.course.title'), { exact: true }).fill('Primeros pasos');
  await press(page, 'dojo.course.publish');
  await expect(part(page, 'course-articles-error')).toContainText(message('dojo.course.articlesReasons.REQUIRED'));
  await picture(page, 'dojo-course-errors');
  await page.getByLabel(message('dojo.course.description'), { exact: true }).fill('Lo que conviene saber el primer día.');
  for (const title of ['Invitar a tu equipo', 'Leer tu primera factura', 'Crear tu cuenta']) await add(page, title);
  await buttonOf(page, 'moveUp', 'Crear tu cuenta').press('Enter');
  await page.keyboard.press('Enter'); // the focus went up with it
  await expect(part(page, 'course-article-title')).toHaveText(['Crear tu cuenta', 'Invitar a tu equipo', 'Leer tu primera factura']);
  await press(page, 'dojo.course.publish');
  await expect(page).toHaveURL(/\/dojo\/courses\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Primeros pasos' })).toBeVisible();
  await expect(part(page, 'course-status')).toHaveText(message('dojo.courses.status.PUBLISHED'));
  await expect(part(page, 'completers-count')).toHaveText(message('dojo.completers.course.none'));
  await expect(part(page, 'course-finishers')).toHaveText(message('dojo.courses.nobody'));

  const customer = await customerOf(world, 'Ana Rojas');
  const [course] = (await customer.customerAcademyHome()).courses;
  expect(course).toMatchObject({ title: 'Primeros pasos', articleCount: 2 }); // the draft waits for its publication
  for (const { id } of (await customer.customerAcademyCourse(course?.id ?? '')).articles) await customer.customerArticlesComplete(id, { number: 1 });
  await page.reload();
  await expect(part(page, 'completer')).toContainText('Ana Rojas');
  await expect(part(page, 'completer').getByRole('link')).toHaveCount(0); // who has only Dojo has no contacts
  await picture(page, 'dojo-course');

  await buttonOf(page, 'removeOf', 'Leer tu primera factura').click();
  await press(page, 'dojo.course.save');
  await expect(part(page, 'course-save-state')).toHaveText(message('dojo.course.savedLive'));
  await part(page, 'back').click();
  await expect(part(page, 'course')).toHaveCount(1);
  await expect(part(page, 'course-finishers')).toHaveText(message('dojo.courses.finishers', { count: 1 }, 1));
  await expect(part(page, 'course-step')).toContainText(['Crear tu cuenta', 'Invitar a tu equipo']);

  await page.getByRole('link', { name: 'Primeros pasos' }).click();
  await part(page, 'course-archive').click();
  await picture(page, 'dojo-course-archive');
  await page.getByRole('dialog').getByRole('button', { name: message('dojo.course.archive'), exact: true }).click();
  await expect(part(page, 'course-status')).toHaveText(message('dojo.courses.status.ARCHIVED'));
  await picture(page, 'dojo-course-archived');
  expect((await customer.customerAcademyHome()).courses).toEqual([]);
});

test('the list reads each course as a way, and the editor adds an article where it goes @critical', async ({ page }) => {
  test.setTimeout(180_000);
  const world = await seedWorkspace();
  await world.asAgent.knowledgeProductsChangeSettings(world.productId, { academyName: 'Academia de obras' });
  const titles = ['Instalar la aplicación en tu teléfono', 'Recuperar el acceso a la aplicación', 'Trabajar sin conexión en la obra', 'Subir el libro de obra desde el celular', 'Cambiar los datos de facturación', 'Descargar una factura', 'Invitar a tu equipo', 'Cerrar el mes'];
  const ids: string[] = [];
  for (const title of titles) ids.push(await written(world, title, title !== 'Cerrar el mes'));
  const made = async (title: string, articleIds: string[], options: { publish?: boolean; certificate?: boolean } = {}) => {
    const course = await world.asAgent.coursesCreate({ productId: world.productId, title, description: 'Instala la aplicación y registra tu primer día, también sin señal.', articleIds, certificate: options.certificate ?? false });
    if (options.publish !== false) await world.asAgent.coursesPublish(course.id, { expectedVersion: course.version });
    return course.id;
  };
  const examOf = (courseId: string, reviewArticleId: string) =>
    world.asAgent.examsSave('course', courseId, { expectedVersion: 0, enabled: true, passMark: 75, attemptsPerDay: 3, shuffled: false, certificate: false, questions: Array.from({ length: 4 }, (_, at) => ({ id: `00000000-0000-7000-8000-0000000000f${at}`, kind: 'TRUE_FALSE' as const, text: '¿Se cierra solo?', options: [], answer: false, reviewArticleId })) });

  const old = await made('Guía del año pasado', [ids[0]!]);
  await world.asAgent.coursesArchive(old, { expectedVersion: 2 });
  await made('Presupuestos de principio a fin', [], { publish: false });
  await made('Todo sobre la obra', ids, { certificate: true });
  await made('Facturación para administradores', [ids[4]!, ids[7]!]);
  const first = await made('Primeros pasos en la obra', ids.slice(0, 4), { certificate: true });
  await examOf(first, ids[0]!);
  const customer = await customerOf(world, 'Ana Rojas');
  for (const id of ids.slice(0, 4)) await customer.customerArticlesComplete(id, { number: 1 });
  const { number, attempt, questions } = await customer.customerExamsRead(first);
  await customer.customerExamsAnswer(first, { number, attempt, answers: questions.map(({ id }) => ({ questionId: id, chosen: ['FALSE'] })) });

  await signIn(page, world.agent);
  await page.goto('/dojo/courses');
  await expect(part(page, 'course').first()).toContainText(message('dojo.courses.certificateName'));
  await expect(part(page, 'courses-search')).toHaveCount(0); // five courses are all in sight
  await picture(page, 'dojo-courses');
  await part(page, 'courses-archived').locator('summary').click();
  await expect(part(page, 'course-title')).toHaveCount(5);
  await picture(page, 'dojo-courses-archived-open');

  await made('Obras pequeñas', [ids[0]!]);
  await made('Obras grandes', [ids[1]!]);
  await page.reload();
  await page.getByLabel(message('dojo.courses.search'), { exact: true }).fill('año');
  await expect(part(page, 'course-title')).toHaveText(['Guía del año pasado']);
  await picture(page, 'dojo-courses-search');
  await page.getByLabel(message('dojo.courses.search'), { exact: true }).fill('zzz');
  await part(page, 'courses-clear').click();
  await expect(part(page, 'course').first()).toBeVisible();

  await part(page, 'course-add-article').click();
  await expect(page.getByLabel(message('dojo.course.search'), { exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(part(page, 'course-insert')).toBeFocused();

  await page.goto(`/dojo/courses/${first}`);
  await expect(part(page, 'exam-card')).toContainText('4 preguntas, se aprueba con 3 correctas');
  await expect(part(page, 'course-finishers')).toHaveText(message('dojo.courses.finishers', { count: 1 }, 1));
  await picture(page, 'dojo-course-editor');
  await part(page, 'course-insert').first().click();
  await expect(page.getByLabel(message('dojo.course.search'), { exact: true })).toBeFocused();
  await picture(page, 'dojo-course-insert');
  await buttonOf(page, 'addOf', 'Invitar a tu equipo').click();
  await expect(part(page, 'course-article-title')).toHaveText([titles[0]!, 'Invitar a tu equipo', titles[1]!, titles[2]!, titles[3]!]);
  await expect(part(page, 'course-article-title').nth(1)).toBeFocused();
  await expect(part(page, 'course-save-state')).toHaveText(message('dojo.article.unsaved'));

  // The bar and, on a phone, the actions stay in sight however far the page is scrolled.
  for (const viewport of [{ width: 1280, height: 600 }, { width: 390, height: 640 }]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(part(page, 'course-save')).toBeInViewport();
    await expect(part(page, 'back')).toBeInViewport();
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await buttonOf(page, 'removeOf', 'Invitar a tu equipo').click(); // nothing is left to save
  await page.goto('/dojo/courses/new');
  await expect(page.getByRole('heading', { level: 1, name: message('dojo.courses.add') })).toBeAttached();
  await expect(part(page, 'certificate')).toBeVisible();
  await picture(page, 'dojo-course-new');
});

test('the editor chooses the image of a course, a drawing or one of their own, and its customers get it @critical', async ({ page }) => {
  test.setTimeout(120_000);
  const world = await seedWorkspace();
  const { id, version } = await world.asAgent.coursesCreate({ productId: world.productId, title: 'Primeros pasos', description: 'Lo que conviene saber el primer día.', articleIds: [await written(world, 'Crear tu cuenta')], certificate: false });
  await world.asAgent.coursesPublish(id, { expectedVersion: version });
  const customer = await customerOf(world, 'Ana Rojas');
  const told = async () => (await customer.customerAcademyCourse(id)).image;
  const save = async () => {
    await press(page, 'dojo.course.save');
    await expect(part(page, 'course-save-state')).toHaveText(message('dojo.course.savedLive'));
  };
  await signIn(page, world.agent);
  await page.goto(`/dojo/courses/${id}`);
  await expect(part(page, 'course-image-is')).toHaveText(message('dojo.course.image.automatic'));
  await part(page, 'course-image-change').press('Enter');
  await page.getByRole('radio', { name: message('dojo.course.image.drawings.CHART'), exact: true }).check();
  await expect(part(page, 'course-image-is')).toHaveText(message('dojo.course.image.drawing', { name: message('dojo.course.image.drawings.CHART') }));
  await picture(page, 'dojo-course-image');
  await save();
  expect(await told()).toEqual({ kind: 'DRAWING', drawing: 'CHART', variant: 'FIRST' });

  // Another category, whose drawings come in two sets of colours (ADR-0184).
  const crane = message('dojo.course.image.drawings.CONSTRUCTION_CRANE');
  await part(page, 'course-image-category').locator('select').selectOption('CONSTRUCTION');
  await page.getByRole('radio', { name: message('dojo.course.image.second', { name: crane }), exact: true }).check();
  await expect(part(page, 'course-image-is')).toHaveText(message('dojo.course.image.drawingSecond', { name: crane }));
  await picture(page, 'dojo-course-image-category');
  await save();
  expect(await told()).toEqual({ kind: 'DRAWING', drawing: 'CONSTRUCTION_CRANE', variant: 'SECOND' });

  await part(page, 'course-image').locator('input[type="file"]').setInputFiles({ name: 'obra.png', mimeType: 'image/png', buffer: png(320, 480, [180, 83, 9]) });
  await expect(part(page, 'course-image-is')).toHaveText(message('dojo.course.image.uploaded'));
  for (const place of ['course-image-now', 'preview-picture']) {
    const shown = part(page, place).locator('img');
    await expect(shown).toHaveJSProperty('naturalWidth', 320);
    const { width, height } = (await shown.boundingBox())!;
    expect(width / height).toBeCloseTo(16 / 9, 1);
  }
  await picture(page, 'dojo-course-image-uploaded');
  await save();
  const image = await told();
  if (image?.kind !== 'UPLOADED') throw new Error('The course has no uploaded image');
  expect((await customer.customerAcademyCourseImage(id, image.imageId)).type).toBe('image/webp');

  await part(page, 'course-image-automatic').press('Enter');
  await expect(part(page, 'course-image-change')).toBeFocused();
  await save();
  expect(await told()).toBeNull();
});

test('whoever completed an article is told that it changed only when the editor says that it matters @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  const id = await written(world, 'Crear tu cuenta');
  const course = await world.asAgent.coursesCreate({ productId: world.productId, title: 'Primeros pasos', description: 'Lo del primer día.', articleIds: [id], certificate: false });
  await world.asAgent.coursesPublish(course.id, { expectedVersion: course.version });
  const customer = await customerOf(world, 'Ana Rojas');
  await customer.customerArticlesComplete(id, { number: 1 });

  await signIn(page, world.agent);
  await page.goto(`/dojo/articles/${id}`);
  await page.getByRole('tab', { name: message('dojo.article.tabs.activity'), exact: true }).click();
  await expect(part(page, 'completer').getByRole('link', { name: 'Ana Rojas' })).toHaveAttribute('href', /\/contacts\//);
  const publishIt = async (summary: string, matters: boolean): Promise<void> => {
    await page.getByLabel(message('dojo.article.summary'), { exact: true }).fill(summary);
    await press(page, 'dojo.article.publish');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(message('dojo.article.publishDialog.text', { count: 1 }, 1));
    if (matters) await dialog.getByRole('checkbox', { name: message('dojo.article.publishDialog.matters') }).check();
    if (matters) await picture(page, 'dojo-article-publish-dialog');
    await dialog.getByRole('button', { name: message('dojo.article.publish'), exact: true }).click();
    await expect(dialog).toHaveCount(0);
  };
  await publishIt('Los pasos, con una coma más.', false);
  await expect(part(page, 'article-version')).toHaveCount(2);
  expect((await customer.customerArticlesRead(id)).completion).toMatchObject({ updated: false });
  await publishIt('Ahora también con tu teléfono.', true);
  await expect(part(page, 'article-version')).toHaveCount(3);
  expect((await customer.customerArticlesRead(id)).completion).toMatchObject({ updated: true });
  await picture(page, 'dojo-article-completers');

  await press(page, 'dojo.article.more');
  await part(page, 'article-archive').click();
  await expect(page.getByRole('dialog')).toContainText(message('dojo.article.archiveDialog.courses', { names: '«Primeros pasos»' }, 1));
  await picture(page, 'dojo-article-archive-dialog');
});
