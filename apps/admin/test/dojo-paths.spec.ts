import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { customerOf } from './support/customer';
import { dojoPersonOf } from './support/dojo';
import { message } from './support/messages';
import { picture } from './support/pictures';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';

/** ADR-0170 §5: a learning path from its first draft to whoever completes it, and what a change of one of its articles tells them. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const part = (page: Page, name: string) => page.locator(`[data-part="${name}"]`);
const press = (page: Page, key: string) => page.getByRole('button', { name: message(key), exact: true }).click();
/** The button of one article of the path, or of those that can join it. */
const buttonOf = (page: Page, key: 'moveUp' | 'removeOf' | 'addOf', title: string): Locator => page.getByRole('button', { name: message(`dojo.path.${key}`, { title }), exact: true });
/** Opens the search after the last article and picks one. */
async function add(page: Page, title: string): Promise<void> {
  await part(page, 'path-insert').last().click();
  await buttonOf(page, 'addOf', title).click();
}

async function written(world: Workspace, title: string, publish = true): Promise<string> {
  const { id, version } = await world.asAgent.articlesCreate({ productId: world.productId, title, summary: 'Los pasos, uno por uno.', text: 'Abre tu perfil.', topicIds: [world.topics.access], language: 'es' });
  if (publish) await world.asAgent.articlesPublish(id, { expectedVersion: version });
  return id;
}

test('an editor builds a learning path, a customer completes it and the editor sees who did @critical', async ({ page }) => {
  test.setTimeout(120_000);
  const world = await seedWorkspace();
  await written(world, 'Crear tu cuenta');
  await written(world, 'Invitar a tu equipo');
  await written(world, 'Leer tu primera factura', false);
  await signIn(page, await dojoPersonOf(world, 'Bruno', 'EDITOR'), /\/dojo$/);
  await page.getByRole('link', { name: message('shell.dojo.paths'), exact: true }).click();
  await expect(page.getByText(message('dojo.paths.empty.title'))).toBeVisible();
  await picture(page, 'dojo-paths-empty');

  await press(page, 'dojo.paths.add');
  await page.getByLabel(message('dojo.path.title'), { exact: true }).fill('Primeros pasos');
  await press(page, 'dojo.path.publish');
  await expect(part(page, 'path-articles-error')).toContainText(message('dojo.path.articlesReasons.REQUIRED'));
  await picture(page, 'dojo-path-errors');
  await page.getByLabel(message('dojo.path.description'), { exact: true }).fill('Lo que conviene saber el primer día.');
  for (const title of ['Invitar a tu equipo', 'Leer tu primera factura', 'Crear tu cuenta']) await add(page, title);
  await buttonOf(page, 'moveUp', 'Crear tu cuenta').press('Enter');
  await page.keyboard.press('Enter'); // the focus went up with it
  await expect(part(page, 'path-article-title')).toHaveText(['Crear tu cuenta', 'Invitar a tu equipo', 'Leer tu primera factura']);
  await press(page, 'dojo.path.publish');
  await expect(page).toHaveURL(/\/dojo\/paths\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Primeros pasos' })).toBeVisible();
  await expect(part(page, 'path-status')).toHaveText(message('dojo.paths.status.PUBLISHED'));
  await expect(part(page, 'completers-count')).toHaveText(message('dojo.completers.path.none'));
  await expect(part(page, 'path-finishers')).toHaveText(message('dojo.paths.nobody'));

  const customer = await customerOf(world, 'Ana Rojas');
  const [path] = (await customer.customerAcademyHome()).paths;
  expect(path).toMatchObject({ title: 'Primeros pasos', articleCount: 2 }); // the draft waits for its publication
  for (const { id } of (await customer.customerAcademyPath(path?.id ?? '')).articles) await customer.customerArticlesComplete(id, { number: 1 });
  await page.reload();
  await expect(part(page, 'completer')).toContainText('Ana Rojas');
  await expect(part(page, 'completer').getByRole('link')).toHaveCount(0); // who has only Dojo has no contacts
  await picture(page, 'dojo-path');

  await buttonOf(page, 'removeOf', 'Leer tu primera factura').click();
  await press(page, 'dojo.path.save');
  await expect(part(page, 'path-save-state')).toHaveText(message('dojo.path.savedLive'));
  await part(page, 'back').click();
  await expect(part(page, 'path')).toHaveCount(1);
  await expect(part(page, 'path-finishers')).toHaveText(message('dojo.paths.finishers', { count: 1 }, 1));
  await expect(part(page, 'path-step')).toContainText(['Crear tu cuenta', 'Invitar a tu equipo']);

  await page.getByRole('link', { name: 'Primeros pasos' }).click();
  await part(page, 'path-archive').click();
  await picture(page, 'dojo-path-archive');
  await page.getByRole('dialog').getByRole('button', { name: message('dojo.path.archive'), exact: true }).click();
  await expect(part(page, 'path-status')).toHaveText(message('dojo.paths.status.ARCHIVED'));
  await picture(page, 'dojo-path-archived');
  expect((await customer.customerAcademyHome()).paths).toEqual([]);
});

test('the list reads each path as a way, and the editor adds an article where it goes @critical', async ({ page }) => {
  test.setTimeout(180_000);
  const world = await seedWorkspace();
  await world.asAgent.knowledgeProductsChangeSettings(world.productId, { academyName: 'Academia de obras' });
  const titles = ['Instalar la aplicación en tu teléfono', 'Recuperar el acceso a la aplicación', 'Trabajar sin conexión en la obra', 'Subir el libro de obra desde el celular', 'Cambiar los datos de facturación', 'Descargar una factura', 'Invitar a tu equipo', 'Cerrar el mes'];
  const ids: string[] = [];
  for (const title of titles) ids.push(await written(world, title, title !== 'Cerrar el mes'));
  const made = async (title: string, articleIds: string[], options: { publish?: boolean; certificate?: boolean } = {}) => {
    const path = await world.asAgent.learningPathsCreate({ productId: world.productId, title, description: 'Instala la aplicación y registra tu primer día, también sin señal.', articleIds, certificate: options.certificate ?? false });
    if (options.publish !== false) await world.asAgent.learningPathsPublish(path.id, { expectedVersion: path.version });
    return path.id;
  };
  const examOf = (pathId: string, reviewArticleId: string) =>
    world.asAgent.examsSave('path', pathId, { expectedVersion: 0, enabled: true, passMark: 75, attemptsPerDay: 3, shuffled: false, certificate: false, questions: Array.from({ length: 4 }, (_, at) => ({ id: `00000000-0000-7000-8000-0000000000f${at}`, kind: 'TRUE_FALSE' as const, text: '¿Se cierra solo?', options: [], answer: false, reviewArticleId })) });

  const old = await made('Guía del año pasado', [ids[0]!]);
  await world.asAgent.learningPathsArchive(old, { expectedVersion: 2 });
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
  await page.goto('/dojo/paths');
  await expect(part(page, 'path').first()).toContainText(message('dojo.paths.certificateName'));
  await expect(part(page, 'paths-search')).toHaveCount(0); // five paths are all in sight
  await picture(page, 'dojo-paths');
  await part(page, 'paths-archived').locator('summary').click();
  await expect(part(page, 'path-title')).toHaveCount(5);
  await picture(page, 'dojo-paths-archived-open');

  await made('Obras pequeñas', [ids[0]!]);
  await made('Obras grandes', [ids[1]!]);
  await page.reload();
  await page.getByLabel(message('dojo.paths.search'), { exact: true }).fill('año');
  await expect(part(page, 'path-title')).toHaveText(['Guía del año pasado']);
  await picture(page, 'dojo-paths-search');
  await page.getByLabel(message('dojo.paths.search'), { exact: true }).fill('zzz');
  await part(page, 'paths-clear').click();
  await expect(part(page, 'path').first()).toBeVisible();

  await part(page, 'path-add-article').click();
  await expect(page.getByLabel(message('dojo.path.search'), { exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(part(page, 'path-insert')).toBeFocused();

  await page.goto(`/dojo/paths/${first}`);
  await expect(part(page, 'exam-card')).toContainText('4 preguntas, se aprueba con 3 correctas');
  await expect(part(page, 'path-finishers')).toHaveText(message('dojo.paths.finishers', { count: 1 }, 1));
  await picture(page, 'dojo-path-editor');
  await part(page, 'path-insert').first().click();
  await expect(page.getByLabel(message('dojo.path.search'), { exact: true })).toBeFocused();
  await picture(page, 'dojo-path-insert');
  await buttonOf(page, 'addOf', 'Invitar a tu equipo').click();
  await expect(part(page, 'path-article-title')).toHaveText([titles[0]!, 'Invitar a tu equipo', titles[1]!, titles[2]!, titles[3]!]);
  await expect(part(page, 'path-article-title').nth(1)).toBeFocused();
  await expect(part(page, 'path-save-state')).toHaveText(message('dojo.article.unsaved'));

  // The bar and, on a phone, the actions stay in sight however far the page is scrolled.
  for (const viewport of [{ width: 1280, height: 600 }, { width: 390, height: 640 }]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(part(page, 'path-save')).toBeInViewport();
    await expect(part(page, 'back')).toBeInViewport();
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await buttonOf(page, 'removeOf', 'Invitar a tu equipo').click(); // nothing is left to save
  await page.goto('/dojo/paths/new');
  await expect(page.getByRole('heading', { level: 1, name: message('dojo.paths.add') })).toBeAttached();
  await expect(part(page, 'certificate')).toBeVisible();
  await picture(page, 'dojo-path-new');
});

test('whoever completed an article is told that it changed only when the editor says that it matters @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  const id = await written(world, 'Crear tu cuenta');
  const path = await world.asAgent.learningPathsCreate({ productId: world.productId, title: 'Primeros pasos', description: 'Lo del primer día.', articleIds: [id], certificate: false });
  await world.asAgent.learningPathsPublish(path.id, { expectedVersion: path.version });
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
  await expect(page.getByRole('dialog')).toContainText(message('dojo.article.archiveDialog.paths', { names: '«Primeros pasos»' }, 1));
  await picture(page, 'dojo-article-archive-dialog');
});
