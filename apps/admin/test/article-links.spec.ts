import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { customerOf } from './support/customer';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

/** ADR-0170 §4, §8: where the academy of a product is, and «Insertar artículo» in a reply. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const directory = fileURLToPath(new URL('../.impeccable/review/', import.meta.url));
/** `shown`: what the picture is of. A change of width takes the page back to its top. */
async function picture(page: Page, name: string, shown: Locator): Promise<void> {
  if (process.env.E2E_SCREENSHOTS !== '1') return;
  mkdirSync(directory, { recursive: true });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    for (const [suffix, viewport] of [['', { width: 1440, height: 900 }], ['-mobile', { width: 390, height: 844 }], ['-narrow', { width: 320, height: 720 }]] as const) {
      await page.setViewportSize(viewport);
      await shown.evaluate((element) => element.scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: `${directory}${name}${suffix}${colorScheme === 'dark' ? '-dark' : ''}.png`, animations: 'disabled' });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 1280, height: 720 });
}
const part = (page: Page, name: string) => page.locator(`[data-part="${name}"]`);

test('the administrator says where the academy is, and the agent links an article in a reply @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  const publish = async (title: string, summary: string, topicId: string): Promise<string> => {
    const { id, version } = await world.asAgent.articlesCreate({ productId: world.productId, title, summary, text: 'Abre tu perfil.', topicIds: [topicId], language: 'es' });
    await world.asAgent.articlesPublish(id, { expectedVersion: version });
    return id;
  };
  await publish('Bajar una factura en PDF', 'Dónde está cada factura y cómo guardarla en tu computador.', world.topics.billing);
  const keys = await publish('Recuperar el acceso a la aplicación', 'Qué hacer cuando no recuerdas tu clave, o cuando el correo para cambiarla no llega.', world.topics.access);
  const invite = await publish('Usuario no encontrado al ingresar', 'Por qué la aplicación no reconoce tu correo.', world.topics.access);
  const old = await publish('Entrar con el correo anterior', 'El correo que tenías antes.', world.topics.access);
  // What the customer read before writing: one that did not solve it, one that helped in the academy and one that is gone when the agent answers.
  await world.asAgent.knowledgeProductsChangeSettings(world.productId, { suggestsArticles: true });
  const customer = await customerOf(world, 'Ana Rojas');
  await customer.customerArticlesRecordReading(old, { place: 'REQUEST' });
  await customer.customerArticlesRecordReading(invite, { place: 'ACADEMY', resolved: true });
  await customer.customerArticlesRecordReading(keys, { place: 'REQUEST', resolved: false });
  const { id: ticketId } = await customer.ticketsOpen({ body: 'No puedo entrar, olvidé la clave.', topicId: world.topics.access });
  await expect.poll(async () => (await world.asAgent.articleReadingsOfTicket(ticketId)).items.length, { message: 'the academy hears of the ticket', timeout: 25_000 }).toBe(3);
  await world.asAgent.articlesArchive(old, { expectedVersion: (await world.asAgent.articlesRead(old)).version });

  await signIn(page, world.agent);
  const openReply = async (): Promise<void> => {
    await page.goto(`/inbox/${ticketId}`);
    const asked = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/article-links'));
    await part(page, 'open-reply').click();
    await asked;
  };
  await test.step('there is nothing to link while nobody said where the academy is', async () => {
    await openReply();
    await expect(part(page, 'open-quick-replies').filter({ visible: true })).toBeVisible();
    await expect(part(page, 'open-articles')).toHaveCount(0);
  });

  await test.step('the administrator says it', async () => {
    await page.goto('/dojo/settings');
    const academy = part(page, 'academy-settings');
    await academy.getByRole('button', { name: message('dojo.settings.actionOf', { action: message('dojo.settings.academy.giveAddress'), title: message('dojo.settings.academy.title') }), exact: true }).click();
    const dialog = page.getByRole('dialog', { name: message('dojo.settings.academy.title') });
    const address = dialog.getByLabel(message('dojo.settings.academy.url'), { exact: true });
    await dialog.getByLabel(message('dojo.settings.academy.label'), { exact: true }).fill('Academia Obralia');
    await address.fill('app.obralia.example/academia');
    const save = dialog.getByRole('button', { name: message('common.save') });
    await save.click();
    await expect(dialog).toContainText(message('dojo.settings.academy.urlInvalid'));
    await expect(address).toHaveAttribute('aria-invalid', 'true');
    await picture(page, 'dojo-settings-academy-wrong', dialog);
    await address.fill(`https://app.obralia.example/academia?tasuke-article=${keys}`);
    await save.click();
    await expect(page.getByRole('status').filter({ hasText: message('dojo.settings.academy.saved') })).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(academy.locator('[data-part="academy-facts"]')).toContainText('https://app.obralia.example/academia');
    await expect(academy).not.toContainText('tasuke-article');
    await picture(page, 'dojo-settings-academy', academy);
  });

  await test.step('the agent inserts one at the caret, and the customer gets its link', async () => {
    await openReply();
    const text = part(page, 'reply-composer').getByRole('textbox', { name: message('tickets.replyComposer.heading') });
    await text.fill('Hola Ana, sigue estos pasos: ');
    await part(page, 'open-articles').click();
    const options = part(page, 'article-option');
    await expect(options.locator('[data-part="title"]')).toHaveText(['Recuperar el acceso a la aplicación', 'Usuario no encontrado al ingresar', 'Bajar una factura en PDF']);
    const list = page.getByRole('listbox', { name: message('tickets.articles.results') });
    await expect(list.getByRole('group', { name: message('tickets.articles.topicGroup') }).getByRole('option')).toHaveCount(2);
    await expect(options.first()).toContainText(message('tickets.articles.readUnsolved'));
    await expect(options.nth(1)).toContainText(message('tickets.articles.readHelped'));
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true'); // never the one that did not solve it
    await picture(page, 'reply-article-picker', part(page, 'article-picker'));
    const search = page.getByRole('combobox', { name: message('tickets.articles.search') });
    await expect(search).toBeFocused();
    await search.press('Escape');
    await expect(part(page, 'article-picker')).toHaveCount(0);
    await expect(text).toBeFocused();
    await part(page, 'open-articles').click();
    await part(page, 'activity').click({ position: { x: 4, y: 4 } }); // the list covers the text: a click beside it puts it away
    await expect(part(page, 'article-picker')).toHaveCount(0);
    await part(page, 'open-articles').click();
    await search.fill('clave');
    await expect(options.locator('[data-part="title"]')).toHaveText(['Recuperar el acceso a la aplicación']);
    await search.press('Enter');
    await expect(part(page, 'article-picker')).toHaveCount(0);
    await expect(text.getByRole('link', { name: 'Recuperar el acceso a la aplicación' })).toHaveAttribute('href', `https://app.obralia.example/academia?tasuke-article=${keys}`);
    await expect(text).toBeFocused();
    await page.keyboard.type(' y me cuentas.');
    await picture(page, 'reply-article-inserted', part(page, 'reply-composer'));
    await part(page, 'send-reply').click();
    await expect.poll(async () => (await world.asAgent.ticketsGet(ticketId)).messages.at(-1)?.body).toBe(`Hola Ana, sigue estos pasos: [Recuperar el acceso a la aplicación](https://app.obralia.example/academia?tasuke-article=${keys}) y me cuentas.`);
  });
});
