import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { customerOf } from './support/customer';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

/** ADR-0170 §4: how the articles did, and the topics nobody has written about. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const directory = fileURLToPath(new URL('../.impeccable/review/', import.meta.url));
async function picture(page: Page, name: string): Promise<void> {
  if (process.env.E2E_SCREENSHOTS !== '1') return;
  mkdirSync(directory, { recursive: true });
  for (const [suffix, viewport] of [['', { width: 1440, height: 900 }], ['-mobile', { width: 390, height: 844 }], ['-narrow', { width: 320, height: 720 }]] as const) {
    await page.setViewportSize(viewport);
    await page.screenshot({ path: `${directory}${name}${suffix}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
}
const part = (page: Page, name: string) => page.locator(`[data-part="${name}"]`);

test('whoever publishes sees how each article did, and the topics with tickets that have none @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  const publish = async (title: string, topicIds: string[]): Promise<string> => {
    const { id, version } = await world.asAgent.articlesCreate({ productId: world.productId, title, summary: 'Los pasos, uno por uno.', text: 'Abre tu perfil.', topicIds, language: 'es' });
    await world.asAgent.articlesPublish(id, { expectedVersion: version });
    return id;
  };

  const asker = await customerOf(world, 'Fabio Lara');
  for (const topicId of [world.topics.billing, world.topics.login, world.topics.login]) await asker.ticketsOpen({ body: 'No me funciona', topicId });

  await signIn(page, world.agent);
  await page.goto('/dojo/indicators');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(message('dojo.indicators.title'));
  await expect(page.getByText(message('dojo.indicators.off.title'))).toBeVisible();
  await expect(part(page, 'uncovered-topic')).toHaveText([/Acceso › Problema de Login\s*2 tickets/, /Facturación\s*1 ticket/]);
  await picture(page, 'dojo-indicators-off');

  await world.asAgent.knowledgeProductsChangeSettings(world.productId, { suggestsArticles: true, academyName: 'Academia' });
  const [keys, invite, old] = [
    await publish('Recuperar el acceso a la aplicación cuando el correo del enlace no llega', [world.topics.access]),
    await publish('Usuario no encontrado al ingresar', [world.topics.access]),
    await publish('Entrar con el correo anterior', [world.topics.access]),
  ];
  await asker.customerArticlesRecordReading(invite, { place: 'ACADEMY', resolved: false });
  for (const [name, resolved] of [['Ana Rojas', true], ['Beto Díaz', true], ['Carla Soto', false], ['Diego Vera', undefined]] as const) {
    const customer = await customerOf(world, name);
    await customer.customerArticlesShown({ articleIds: [keys, invite, old] });
    await customer.customerArticlesRecordReading(keys, { place: 'REQUEST', ...(resolved === undefined ? {} : { resolved }) });
    if (resolved === false) await customer.ticketsOpen({ body: 'Sigo sin poder entrar', topicId: world.topics.access });
  }
  const reader = await customerOf(world, 'Elsa Mora');
  await reader.customerArticlesRecordReading(old, { place: 'REQUEST' });
  await reader.customerArticlesRecordReading(invite, { place: 'ACADEMY', resolved: true });
  await reader.customerArticlesRecordReading(keys, { place: 'ACADEMY' });
  await world.asAgent.articlesArchive(old, { expectedVersion: (await world.asAgent.articlesRead(old)).version });
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  await expect
    .poll(async () => (await world.asAgent.knowledgeProductsIndicators(world.productId, { from: new Date(now - day).toISOString(), to: new Date(now + day).toISOString() })).totals, { message: 'the academy hears of the ticket', timeout: 25_000 })
    .toEqual({ shown: 12, opened: 5, resolved: 2, unresolved: 1, tickets: 1, academy: { opened: 3, resolved: 1, unresolved: 1 } });

  await page.reload();
  const rowsOf = (place: string) => part(page, place).locator('[data-part="indicators-row"]');
  const rows = rowsOf('indicators-suggested');
  await expect(rows).toHaveCount(3);
  await expect(part(page, 'indicators-resolved')).toContainText(/67\s%/);
  await expect(part(page, 'indicators-unanswered')).toContainText('2');
  await expect(rows.filter({ hasText: 'Recuperar el acceso' }).getByRole('cell')).toHaveText(['4', '4', /67\s%\s+2 de 3/, '1', '1']);
  await expect(rows.filter({ hasText: 'Entrar con el correo anterior' })).toContainText(message('dojo.indicators.table.unpublished'));
  await expect(part(page, 'academy-resolved')).toContainText(/50\s%/);
  const academy = rowsOf('indicators-academy');
  await expect(academy).toHaveCount(2); // the archived one was not opened there
  await expect(academy.first()).toContainText('Usuario no encontrado al ingresar');
  await expect(academy.first().getByRole('cell')).toHaveText(['2', /50\s%\s+1 de 2/, '0']);
  await expect(part(page, 'uncovered-topic')).toHaveCount(2); // the ticket of Ana's topic has its article
  await picture(page, 'dojo-indicators');
  await page.emulateMedia({ colorScheme: 'dark' });
  await picture(page, 'dojo-indicators-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await rows.first().getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/dojo/articles/${keys}$`));
});
