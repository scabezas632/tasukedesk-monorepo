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
  for (const title of ['Invitar a tu equipo', 'Leer tu primera factura', 'Crear tu cuenta']) await buttonOf(page, 'addOf', title).click();
  await buttonOf(page, 'moveUp', 'Crear tu cuenta').press('Enter');
  await page.keyboard.press('Enter'); // the focus went up with it
  await expect(part(page, 'path-article-title')).toHaveText(['Crear tu cuenta', 'Invitar a tu equipo', 'Leer tu primera factura']);
  await press(page, 'dojo.path.publish');
  await expect(page).toHaveURL(/\/dojo\/paths\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Primeros pasos' })).toBeVisible();
  await expect(part(page, 'path-status')).toHaveText(message('dojo.paths.status.PUBLISHED'));
  await expect(part(page, 'completers-count')).toHaveText(message('dojo.completers.path.none'));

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
  await page.getByRole('link', { name: message('dojo.paths.title'), exact: true }).first().click();
  await expect(part(page, 'path')).toHaveCount(1);
  await expect(part(page, 'path').getByRole('cell')).toContainText(['Primeros pasos', message('dojo.paths.status.PUBLISHED'), '2', '1', 'Bruno']);
  await picture(page, 'dojo-paths');

  await page.getByRole('link', { name: 'Primeros pasos' }).click();
  await part(page, 'path-archive').click();
  await picture(page, 'dojo-path-archive');
  await page.getByRole('dialog').getByRole('button', { name: message('dojo.path.archive'), exact: true }).click();
  await expect(part(page, 'path-status')).toHaveText(message('dojo.paths.status.ARCHIVED'));
  await picture(page, 'dojo-path-archived');
  expect((await customer.customerAcademyHome()).paths).toEqual([]);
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
