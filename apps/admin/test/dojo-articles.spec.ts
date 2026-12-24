import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { png } from './support/png';
import { agent as administrator } from './support/ports';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';

/** ADR-0170 §1, §9: an article from its first draft to the customers, and two people in it. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const directory = fileURLToPath(new URL('../.impeccable/review/', import.meta.url));
async function picture(page: Page, name: string): Promise<void> {
  if (process.env.E2E_SCREENSHOTS !== '1') return;
  mkdirSync(directory, { recursive: true });
  for (const [suffix, viewport] of [['', { width: 1440, height: 900 }], ['-mobile', { width: 390, height: 844 }], ['-narrow', { width: 320, height: 720 }]] as const) {
    await page.setViewportSize(viewport);
    await page.screenshot({ path: `${directory}${name}${suffix}.png`, fullPage: true });
    // Nothing is wider than the screen, whatever its size.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
}

const part = (page: Page, name: string) => page.locator(`[data-part="${name}"]`);
const title = (page: Page) => page.getByLabel(message('dojo.article.title'), { exact: true });
const text = (page: Page) => page.getByRole('textbox', { name: message('dojo.article.text'), exact: true });
const press = (page: Page, key: string) => page.getByRole('button', { name: message(key), exact: true }).click();
const saveState = (page: Page) => part(page, 'article-save-state');

/** Somebody with a role only in Dojo, in the product of `world`. */
async function personOf(world: Workspace, name: string, role: 'AUTHOR' | 'EDITOR'): Promise<{ subject: string; email: string; name: string }> {
  const admin = await platformAdminClient();
  const subject = `e2e-${name.toLowerCase()}-${world.prefix.toLowerCase()}`;
  const person = { subject, email: `${subject}@example.test`, name: `${name} ${world.prefix}` };
  const { id } = await admin.agentsRegister({ displayName: person.name, email: person.email });
  await admin.agentsLinkIdentity(id, { provider: administrator.provider, subject });
  await admin.agentsGrantKnowledgeRole(id, world.productId, { role });
  return person;
}

test('an author writes an article and an editor publishes it; its changes wait until they are published @critical', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const world = await seedWorkspace();
  await signIn(page, await personOf(world, 'Marta', 'AUTHOR'), /\/dojo$/);
  await expect(page.getByText(message('dojo.articles.empty.title'))).toBeVisible();
  await picture(page, 'dojo-articles-empty');

  await press(page, 'dojo.articles.add');
  await title(page).fill('Cambiar la clave de acceso');
  await text(page).click();
  await page.keyboard.type('# Desde tu perfil\nEntra a tu perfil y elige **Seguridad**.');
  await press(page, 'dojo.article.save');
  await expect(page).toHaveURL(/\/dojo\/articles\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Cambiar la clave de acceso' })).toBeVisible();
  await expect(part(page, 'article-publish')).toHaveCount(0);
  const address = page.url();

  const editorPage = await (await browser.newContext({ locale: 'es-ES', timezoneId: 'UTC' })).newPage();
  await signIn(editorPage, await personOf(world, 'Bruno', 'EDITOR'), /\/dojo$/);
  await editorPage.getByRole('link', { name: 'Cambiar la clave de acceso' }).click();
  await expect(part(editorPage, 'article-editing')).toContainText(`Marta ${world.prefix}`);
  await press(editorPage, 'dojo.article.publish');
  await expect(part(editorPage, 'article-summary')).toContainText(message('dojo.article.reasons.REQUIRED'));
  await picture(editorPage, 'dojo-article-errors');
  await editorPage.getByLabel(message('dojo.article.summary'), { exact: true }).fill('Los pasos para elegir otra clave cuando olvidaste la tuya.');
  await editorPage.getByRole('checkbox', { name: 'Acceso › Problema de Login' }).check();
  await press(editorPage, 'dojo.article.publish');
  await expect(part(editorPage, 'article-status')).toHaveText(message('dojo.articles.status.PUBLISHED'));
  await expect(part(editorPage, 'article-version')).toHaveCount(1);
  await picture(editorPage, 'dojo-article-published');

  // The author still has the text from before: saving it does not write over what was published.
  await title(page).fill('Mi otro título');
  await expect(saveState(page)).toHaveText(message('dojo.article.unsaved'));
  await press(page, 'dojo.article.save');
  await expect(part(page, 'article-conflict')).toContainText(message('dojo.article.conflict.title'));
  await expect(title(page)).toHaveValue('Mi otro título');
  await picture(page, 'dojo-article-conflict');
  await press(page, 'dojo.article.conflict.keepMine');
  await expect(saveState(page)).toHaveText(message('dojo.article.saved'));
  await expect(part(page, 'article-pending')).toBeVisible();

  // Leaving with something unsaved asks first.
  await title(page).fill('Un tercer título');
  await page.getByRole('link', { name: message('dojo.articles.title') }).first().click();
  await press(page, 'config.unsavedChanges.stay');
  await expect(page).toHaveURL(address);
  await page.getByRole('link', { name: message('dojo.articles.title') }).first().click();
  await press(page, 'config.unsavedChanges.leave');
  await expect(page).toHaveURL(/\/dojo$/);
  await expect(part(page, 'article')).toContainText('Mi otro título');
  await expect(part(page, 'article-pending')).toBeVisible();
  await picture(page, 'dojo-articles');
});

test('whoever has only Desk reads what is published, never a draft @critical', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const world = await seedWorkspace();
  await signIn(page, await personOf(world, 'Bruno', 'EDITOR'), /\/dojo$/);
  for (const [name, publish] of [['Leer una factura', true], ['Borrador secreto', false]] as const) {
    await page.goto('/dojo/articles/new');
    await title(page).fill(name);
    await page.getByLabel(message('dojo.article.summary'), { exact: true }).fill('Qué dice cada parte.');
    await text(page).click();
    await page.keyboard.type('Cada línea es un cobro.');
    await page.getByRole('checkbox', { name: 'Facturación' }).check();
    await press(page, publish ? 'dojo.article.publish' : 'dojo.article.save');
    await expect(page).toHaveURL(/\/dojo\/articles\/[0-9a-f-]{36}$/);
  }

  const admin = await platformAdminClient();
  const subject = `e2e-lector-${world.prefix.toLowerCase()}`;
  const { id } = await admin.agentsRegister({ displayName: `Lucía ${world.prefix}`, email: `${subject}@example.test` });
  await admin.agentsLinkIdentity(id, { provider: administrator.provider, subject });
  await admin.agentsGrantRole(id, world.productId, { role: 'AGENT' });
  const reader = await (await browser.newContext({ locale: 'es-ES', timezoneId: 'UTC' })).newPage();
  await signIn(reader, { subject, email: `${subject}@example.test` });
  await reader.goto('/dojo');
  await expect(part(reader, 'article-title')).toHaveText(['Leer una factura']);
  await expect(part(reader, 'article-add')).toHaveCount(0);
  await reader.getByRole('link', { name: 'Leer una factura' }).click();
  await expect(part(reader, 'article-body')).toContainText('Cada línea es un cobro.');
  await expect(part(reader, 'article-editor')).toHaveCount(0);
  await picture(reader, 'dojo-article-reader');
});

test('an article with a table, a callout and an image reads as it was written @critical', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const world = await seedWorkspace();
  await signIn(page, await personOf(world, 'Bruno', 'EDITOR'), /\/dojo$/);
  await page.goto('/dojo/articles/new');
  await title(page).fill('Qué trae cada plan');
  await page.getByLabel(message('dojo.article.summary'), { exact: true }).fill('Los planes, uno al lado del otro.');
  await page.getByRole('checkbox', { name: 'Facturación' }).check();
  await text(page).click();

  await page.keyboard.type('Puedes cambiar de plan cuando quieras.');
  await page.keyboard.press('Enter');
  await press(page, 'dojo.article.table.insert');
  for (const cell of ['Plan', 'Usuarios', 'Soporte', 'Básico', '3', 'Por correo', 'Equipo', '25', 'Por correo y chat']) {
    await page.keyboard.type(cell);
    if (cell !== 'Por correo y chat') await page.keyboard.press('Tab');
  }
  await press(page, 'dojo.article.table.change');
  await picture(page, 'dojo-article-table-menu');
  await page.keyboard.press('Escape');
  await text(page).getByText('Por correo y chat').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter'); // out of the table from its last row
  await page.keyboard.type('El cambio rige desde el próximo cobro.');
  const callout = page.locator('[data-tool="callout-warning"]');
  if (!(await callout.isVisible())) await page.locator('[data-tool="more"]').click();
  await callout.click();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter'); // out of the callout from its empty line
  await page.locator('[data-part="rich-image-input"]').setInputFiles({ name: 'IMG_2034.png', mimeType: 'image/png', buffer: png(900, 420, [196, 214, 236]) });
  await page.locator('[data-part="image-alt-text"]').fill('La pantalla de planes con el botón «Cambiar»');
  await picture(page, 'dojo-article-image-words');
  await page.locator('[data-part="image-alt-text"]').press('Enter');
  await press(page, 'dojo.article.publish');
  await expect(part(page, 'article-status')).toHaveText(message('dojo.articles.status.PUBLISHED'));
  await picture(page, 'dojo-article-blocks-editor');

  // What was saved opens again as it was written.
  await page.reload();
  await expect(text(page).locator('table tr')).toHaveCount(3);
  await expect(text(page).locator('[data-callout="WARNING"]')).toContainText('El cambio rige desde el próximo cobro.');

  const reader = await (await browser.newContext({ locale: 'es-ES', timezoneId: 'UTC' })).newPage();
  const admin = await platformAdminClient();
  const subject = `e2e-lector-${world.prefix.toLowerCase()}`;
  const { id } = await admin.agentsRegister({ displayName: `Lucía ${world.prefix}`, email: `${subject}@example.test` });
  await admin.agentsLinkIdentity(id, { provider: administrator.provider, subject });
  await admin.agentsGrantRole(id, world.productId, { role: 'AGENT' });
  await signIn(reader, { subject, email: `${subject}@example.test` });
  await reader.goto(new URL(page.url()).pathname);
  await expect(part(reader, 'article-table').getByRole('columnheader')).toHaveText(['Plan', 'Usuarios', 'Soporte']);
  await expect(part(reader, 'article-callout')).toContainText(message('dojo.article.callout.WARNING'));
  await expect(part(reader, 'article-callout').locator('img')).toHaveCount(0);
  const image = reader.getByRole('img', { name: 'La pantalla de planes con el botón «Cambiar»' });
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(900);
  await picture(reader, 'dojo-article-blocks-reader');
});

test('an article is reviewed in time by who is in charge @critical', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const world = await seedWorkspace();
  const author = await personOf(world, 'Marta', 'AUTHOR');
  await signIn(page, await personOf(world, 'Bruno', 'EDITOR'), /\/dojo$/);
  await page.goto('/dojo/articles/new');
  await title(page).fill('Descargar una factura');
  await page.getByLabel(message('dojo.article.summary'), { exact: true }).fill('Dónde está cada factura y cómo guardarla.');
  await text(page).click();
  await page.keyboard.type('Abre **Facturación** y elige el mes.');
  await page.getByRole('checkbox', { name: 'Facturación' }).check();
  await press(page, 'dojo.article.publish');
  await expect(part(page, 'article-status')).toHaveText(message('dojo.articles.status.PUBLISHED'));
  await expect(part(page, 'article-owner')).toContainText(`Bruno ${world.prefix}`);
  await expect(part(page, 'article-validity').locator('.notice')).toHaveCount(0);

  // The editor leaves it to the author, for tomorrow.
  const address = new URL(page.url()).pathname;
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await press(page, 'dojo.article.validity.change');
  await page.getByLabel(message('dojo.article.validity.dialog.owner'), { exact: true }).selectOption({ label: author.name });
  await page.getByLabel(message('dojo.article.validity.dialog.date'), { exact: true }).fill(tomorrow);
  await picture(page, 'dojo-article-validity-dialog');
  await press(page, 'dojo.article.validity.dialog.submit');
  await expect(part(page, 'article-owner')).toContainText(author.name);
  await expect(part(page, 'article-validity').locator('.notice')).toHaveCount(1);
  await picture(page, 'dojo-article-validity-due');

  const authorPage = await (await browser.newContext({ locale: 'es-ES', timezoneId: 'America/Santiago' })).newPage();
  await signIn(authorPage, author, /\/dojo$/);
  await expect(part(authorPage, 'articles-mine')).toBeVisible();
  await picture(authorPage, 'dojo-articles-to-review');
  await part(authorPage, 'articles-mine').getByRole('button').click();
  await authorPage.getByRole('link', { name: 'Descargar una factura' }).click();
  await expect(authorPage).toHaveURL(new RegExp(`${address}$`));
  await expect(part(authorPage, 'article-review-change')).toHaveCount(0);
  await part(authorPage, 'article-renew').click();
  await expect(part(authorPage, 'article-validity').locator('.notice')).toHaveCount(0);
  await authorPage.goto('/dojo');
  await expect(part(authorPage, 'article')).toContainText('Descargar una factura');
  await expect(part(authorPage, 'articles-mine')).toHaveCount(0);
});
