import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { customerOf } from './support/customer';
import { message } from './support/messages';
import { platformAdminClient } from './support/admin-api';
import { picture } from './support/pictures';
import { agent } from './support/ports';
import { seedWorkspace, signIn } from './support/seed';

/** ADR-0170 §4, §10: what a customer read, next to the ticket they opened, and its erasure with what they completed. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const part = (page: Page, name: string) => page.locator(`[data-part="${name}"]`);
/** A card of the page of a contact at the width of a small desk, which `picture` does not take. */
const smallDesk = async (page: Page, name: string): Promise<void> => {
  if (process.env.E2E_SCREENSHOTS !== '1') return;
  const directory = fileURLToPath(new URL('../.impeccable/review/', import.meta.url));
  mkdirSync(directory, { recursive: true });
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.screenshot({ path: `${directory}${name}-1024.png`, fullPage: true, animations: 'disabled' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 720 });
};

test('the agent sees what the customer read, next to their ticket and on their page, and the administrator erases it @critical', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const world = await seedWorkspace();
  const publish = async (title: string): Promise<string> => {
    const { id, version } = await world.asAgent.articlesCreate({ productId: world.productId, title, summary: 'Los pasos, uno por uno.', text: 'Abre tu perfil.', topicIds: [world.topics.access], language: 'es' });
    await world.asAgent.articlesPublish(id, { expectedVersion: version });
    return id;
  };
  const [keys, invite, old] = [await publish('Recuperar el acceso a la aplicación'), await publish('Usuario no encontrado al ingresar'), await publish('Entrar con el correo anterior')];
  await world.asAgent.knowledgeProductsChangeSettings(world.productId, { suggestsArticles: true });

  const customer = await customerOf(world, 'Ana Rojas');
  await customer.customerArticlesRecordReading(old, { place: 'REQUEST' });
  await customer.customerArticlesRecordReading(invite, { place: 'ACADEMY', resolved: true });
  await customer.customerArticlesRecordReading(keys, { place: 'REQUEST' });
  await customer.customerArticlesRecordReading(keys, { place: 'REQUEST', resolved: false });
  await customer.customerArticlesComplete(keys, { number: 1 });
  const { id: ticketId } = await customer.ticketsOpen({ body: 'Sigo sin poder entrar', topicId: world.topics.access });
  await expect.poll(async () => (await world.asAgent.articleReadingsOfTicket(ticketId)).items.length, { message: 'the academy hears of the ticket', timeout: 25_000 }).toBe(3);
  await world.asAgent.articlesArchive(old, { expectedVersion: (await world.asAgent.articlesRead(old)).version });

  await signIn(page, world.agent);
  await page.goto(`/inbox/${ticketId}`);
  const section = part(page, 'ticket-article-readings');
  const line = section.getByRole('button');
  await expect(line).toContainText(message('tickets.detail.articleReadings.summary', { count: 3 }, 3));
  await expect(line).toContainText(message('tickets.detail.articleReadings.unsolved', { count: 1 }, 1));
  const readings = part(page, 'article-reading');
  await expect(readings.first()).toBeHidden();
  await section.scrollIntoViewIfNeeded();
  await picture(page, 'ticket-article-readings-closed');
  await line.click();
  await expect(line).toHaveAttribute('aria-expanded', 'true');
  await expect(readings).toHaveCount(3);
  await expect(readings.first()).toContainText('Recuperar el acceso a la aplicación');
  await expect(readings.first()).toContainText(message('tickets.detail.articleReadings.answer.no'));
  await expect(readings.nth(1)).toContainText(message('tickets.detail.articleReadings.academy.yes'));
  await expect(readings.last()).toContainText(message('tickets.detail.articleReadings.unpublished', { answer: message('tickets.detail.articleReadings.answer.none') }));
  await expect(readings.last().getByRole('link')).toHaveCount(0);
  await part(page, 'ticket-article-readings').scrollIntoViewIfNeeded();
  await picture(page, 'ticket-article-readings');
  const [article] = await Promise.all([page.waitForEvent('popup'), readings.first().getByRole('link').click()]);
  await expect(article).toHaveURL(new RegExp(`/dojo/articles/${keys}$`));
  await article.close();

  const [contact] = (await world.asAgent.contactDirectoryList({ productId: world.productId })).items;
  const contactPath = `/contacts/${contact?.id ?? ''}`;
  await page.goto(contactPath);
  const card = part(page, 'contact-academy');
  const rows = part(page, 'academy-reading');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText(message('tickets.detail.articleReadings.answer.no'));
  await expect(rows.first()).toContainText(message('contacts.articleReadings.completedMark'));
  await expect(rows.first().getByRole('link')).toHaveAttribute('href', `/dojo/articles/${keys}`);
  await expect(rows.nth(1)).toContainText(message('tickets.detail.articleReadings.academy.yes'));
  await expect(rows.last()).toContainText(message('tickets.detail.articleReadings.unpublished', { answer: message('tickets.detail.articleReadings.answer.none') }));
  await expect(rows.last().getByRole('link')).toHaveCount(0);
  await expect(part(page, 'academy-retention')).toHaveText(message('contacts.articleReadings.keptRetention'));
  await picture(page, 'contact-academy');
  await smallDesk(page, 'contact-academy');

  // Somebody in Desk who does not administer the product is told the same, and cannot erase it.
  const admin = await platformAdminClient();
  const viewer = { subject: `e2e-viewer-${world.prefix}`, email: `vera-${world.prefix.toLowerCase()}@example.test`, displayName: 'Vera Viewer' };
  const { id: viewerId } = await admin.agentsRegister({ displayName: viewer.displayName, email: viewer.email });
  await admin.agentsLinkIdentity(viewerId, { provider: agent.provider, subject: viewer.subject });
  await admin.agentsGrantRole(viewerId, world.productId, { role: 'VIEWER' });
  const theirs = await browser.newContext();
  const other = await theirs.newPage();
  await signIn(other, viewer);
  await other.goto(contactPath);
  await expect(part(other, 'academy-reading')).toHaveCount(3);
  await expect(part(other, 'academy-erase')).toHaveCount(0);
  await expect(part(other, 'academy-retention')).toHaveText(message('contacts.articleReadings.retention'));
  await theirs.close();

  await page.setViewportSize({ width: 1280, height: 720 });
  await part(page, 'academy-erase').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Guarda 3 lecturas y 1 completado.');
  await expect(dialog).toContainText('Ana Rojas');
  await picture(page, 'contact-academy-dialog');
  await dialog.getByRole('button', { name: message('contacts.articleReadings.confirm'), exact: true }).click();
  await expect(part(page, 'academy-erased')).toBeVisible();
  await expect(rows).toHaveCount(0);
  await expect(card.getByRole('heading')).toBeFocused();
  await picture(page, 'contact-academy-erased');

  const read = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/knowledge/tickets/${ticketId}/readings`);
  await page.goto(`/inbox/${ticketId}`);
  expect(await (await read).json()).toEqual({ items: [] });
  await expect(part(page, 'ticket-article-readings')).toHaveCount(0);

  // Ten at most, long titles whole, and the card of who has only what they completed, with no reading left.
  const long = 'Cómo recuperar el acceso a la aplicación cuando el correo de la cuenta ya no existe';
  const many: string[] = [];
  for (let n = 1; n <= 11; n++) many.push(await publish(`${long} (parte ${n})`));
  const reader = await customerOf(world, 'Beto Soto');
  for (const id of many) await reader.customerArticlesRecordReading(id, { place: 'ACADEMY' });
  const finisher = await customerOf(world, 'Carla Díaz');
  await finisher.customerArticlesComplete(invite, { number: 1 });
  const people = (await world.asAgent.contactDirectoryList({ productId: world.productId })).items;
  const contactOf = (name: string): string => `/contacts/${people.find((person) => person.displayName === name)?.id ?? ''}`;
  await page.goto(contactOf('Beto Soto'));
  await expect(rows).toHaveCount(10);
  await picture(page, 'contact-academy-ten');
  await smallDesk(page, 'contact-academy-ten');
  await page.goto(contactOf('Carla Díaz'));
  await expect(part(page, 'academy-kept')).toContainText(message('contacts.articleReadings.keptOnly', { kept: '1 completado' }));
  await expect(rows).toHaveCount(0);
  await picture(page, 'contact-academy-kept');
});
