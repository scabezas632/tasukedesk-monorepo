import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { customerOf } from './support/customer';
import { dojoPersonOf } from './support/dojo';
import { message } from './support/messages';
import { picture } from './support/pictures';
import { seedWorkspace, signIn } from './support/seed';

/** ADR-0170 §4: how the articles did, and the topics nobody has written about. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const part = (page: Page, name: string) => page.locator(`[data-part="${name}"]`);

test('whoever publishes sees what to write and what to improve with why, and how each article did @critical', async ({ page }) => {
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
  await expect(page.getByText(message('dojo.indicators.unwritten.title'))).toBeVisible();
  await expect(part(page, 'uncovered-topic')).toHaveText([/Acceso › Problema de Login\s*2 tickets/, /Facturación\s*1 ticket/]);
  await picture(page, 'dojo-indicators-unwritten');

  const quiet = await publish('Descargar una factura', [world.topics.billing]);
  await page.reload();
  await expect(part(page, 'articles-to-improve')).toContainText(message('dojo.indicators.improve.none'));
  await expect(part(page, 'indicators-shown')).toContainText(message('dojo.indicators.off.title'));
  await expect(page.getByRole('link', { name: message('dojo.indicators.off.settings') })).toBeVisible();
  await picture(page, 'dojo-indicators-off');
  // Nothing to do: the two topics have their article, and nobody was asked anything.
  const covering = await publish('Recuperar el acceso desde el correo', [world.topics.login]);
  await world.asAgent.knowledgeProductsChangeSettings(world.productId, { suggestsArticles: true, academyName: 'Academia' });
  await page.reload();
  await expect(part(page, 'uncovered-topics')).toContainText(message('dojo.indicators.topics.covered'));
  await expect(page.locator('header [data-part="description"]')).toContainText('no hay nada por escribir ni por mejorar');
  await picture(page, 'dojo-indicators-nothing-to-do');
  for (const id of [quiet, covering]) await world.asAgent.articlesArchive(id, { expectedVersion: (await world.asAgent.articlesRead(id)).version });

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
  await reader.ticketsOpen({ body: 'Sigo sin poder entrar', topicId: world.topics.access });
  await world.asAgent.articlesArchive(old, { expectedVersion: (await world.asAgent.articlesRead(old)).version });
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  await expect
    .poll(async () => (await world.asAgent.knowledgeProductsIndicators(world.productId, { from: new Date(now - day).toISOString(), to: new Date(now + day).toISOString() })).totals, { message: 'the academy hears of the ticket', timeout: 25_000 })
    .toEqual({ shown: 12, opened: 5, resolved: 2, unresolved: 1, tickets: 2, academy: { opened: 3, resolved: 1, unresolved: 1 } });

  await page.reload();
  await expect(page.locator('header [data-part="description"]')).toHaveText(/^En estos 30 días hay 2 temas por escribir y \d artículos por mejorar\.$/);
  const improve = part(page, 'improve-row');
  await expect(improve.filter({ hasText: 'Recuperar el acceso a la aplicación' })).toContainText('1 de 3 dijo que no resolvió, y hubo 1 ticket después');
  await expect(improve.filter({ hasText: 'Usuario no encontrado' })).toContainText('1 de 2 dijo que no le sirvió');
  await expect(improve.filter({ hasText: 'Entrar con el correo anterior' })).toContainText(`1 ticket después de leerlo. ${message('dojo.indicators.improve.unpublished')}`);
  await expect(part(page, 'indicators-shown')).toContainText('5 de 12');
  await expect(part(page, 'indicators-resolved')).toContainText('2 de 3');
  await expect(part(page, 'academy-resolved')).toContainText('1 de 2');
  await picture(page, 'dojo-indicators');

  const toggle = page.getByRole('button', { name: message('dojo.indicators.table.show') });
  await toggle.click();
  await expect(page.getByRole('button', { name: message('dojo.indicators.table.hide') })).toHaveAttribute('aria-expanded', 'true');
  const rows = part(page, 'indicators-row');
  await expect(rows.filter({ hasText: 'Recuperar el acceso a la aplicación' }).getByRole('cell')).toHaveText(['4', '4', /67\s%\s+2 de 3/, '1', '1', '1', '—Sin datos', '1']);
  await expect(rows.filter({ hasText: 'Entrar con el correo anterior' })).toContainText(message('dojo.indicators.table.unpublished'));
  await picture(page, 'dojo-indicators-table');

  // A role in Dojo only: no tickets to speak of.
  await page.getByRole('link', { name: message('dojo.indicators.topics.writeNamed', { topic: 'Facturación' }) }).click();
  await expect(page).toHaveURL(new RegExp(`/dojo/articles/new\\?topic=${world.topics.billing}$`));
  await page.goto('/dojo/indicators');
  await page.getByRole('link', { name: message('dojo.indicators.improve.editNamed', { title: 'Usuario no encontrado al ingresar' }) }).click();
  await expect(page).toHaveURL(new RegExp(`/dojo/articles/${invite}$`));

  // A role in Dojo only: no tickets, so no «Qué escribir» and no topics in the sentence.
  const writer = await dojoPersonOf(world, 'Marta', 'EDITOR');
  await page.context().clearCookies();
  await signIn(page, writer, /\/dojo$/);
  await page.goto('/dojo/indicators');
  await expect(page.locator('header [data-part="description"]')).toHaveText(/^En estos 30 días hay \d artículos por mejorar\.$/);
  await expect(part(page, 'uncovered-topics')).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByRole('button', { name: message('dojo.indicators.table.show') }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
