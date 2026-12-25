import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { customerOf } from './support/customer';
import { message } from './support/messages';
import { picture } from './support/pictures';
import { seedWorkspace, signIn } from './support/seed';

/** ADR-0170 §4, §10: what a customer read, next to the ticket they opened, and its erasure with what they completed. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const part = (page: Page, name: string) => page.locator(`[data-part="${name}"]`);

test('the agent sees what the customer read before writing, and the administrator erases it @critical', async ({ page }) => {
  test.setTimeout(90_000);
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
  await page.goto(`/contacts/${contact?.id ?? ''}`);
  await expect(part(page, 'kept-readings')).toContainText('3 lecturas, 1 completado');
  await picture(page, 'contact-article-readings');
  await part(page, 'kept-readings').getByRole('button').click();
  await expect(page.getByRole('dialog')).toContainText('Ana Rojas');
  await picture(page, 'contact-article-readings-dialog');
  await page.getByRole('dialog').getByRole('button', { name: message('contacts.articleReadings.confirm'), exact: true }).click();
  await expect(part(page, 'readings-erased')).toBeVisible();
  await expect(part(page, 'kept-readings')).toHaveCount(0);
  await expect(part(page, 'contact-article-readings').getByRole('heading')).toBeFocused();
  await picture(page, 'contact-article-readings-erased');

  const read = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/knowledge/tickets/${ticketId}/readings`);
  await page.goto(`/inbox/${ticketId}`);
  expect(await (await read).json()).toEqual({ items: [] });
  await expect(part(page, 'ticket-article-readings')).toHaveCount(0);
});
