import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { picture, shot } from './support/pictures';
import { openPortalSites, PRODUCT_PAGE, portalBrowser } from './support/portal-site';
import { agent as administrator, urls } from './support/ports';
import { seedWorkspace, signIn } from './support/seed';

/** ADR-0176: the portal of the academy, from its card in Dojo to a customer who enters it with the account of the product. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const part = (page: Page, name: string) => page.locator(`[data-part="${name}"]`);
const words = (key: string, values: Record<string, string> = {}) => message(`dojo.portal.${key}`, values);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => part(page, name).locator('input, textarea, select');
const drawn = (page: Page) => page.frameLocator('iframe');

test.use(portalBrowser);

/** A domain is of one portal at a time: a try that failed leaves it free for the next one, and the port of its sites too. */
/** `#0f766e`, as a browser says it. */
const HEADER = 'rgb(15, 118, 110)';
const undo: Array<() => Promise<unknown>> = [];
test.afterEach(async () => {
  for (const step of undo.splice(0)) await step();
});

test('the administrator sets the portal up with its preview, turns it on, and a customer enters with the account of the product @critical', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const world = await seedWorkspace();
  await world.asAgent.knowledgeProductsChangeSettings(world.productId, { academyName: 'Academia Obra Pro' });
  const { id: articleId, version } = await world.asAgent.articlesCreate({ productId: world.productId, title: 'First steps', summary: 'What to do on your first day.', text: 'Open your profile.', topicIds: [world.topics.access], language: 'en' });
  await world.asAgent.articlesPublish(articleId, { expectedVersion: version });
  await signIn(page, world.agent);

  await test.step('from its card, with nothing written yet, it says what it needs', async () => {
    await page.goto('/dojo/settings');
    await expect(part(page, 'academy-portal')).toBeVisible();
    await picture(page, 'portal-settings-off');
    await part(page, 'academy-portal').getByRole('link', { name: words('card.setUp') }).click();
    await expect(page).toHaveURL(/\/dojo\/settings\/portal$/);
    await expect(page.getByRole('heading', { level: 1, name: words('title') })).toBeVisible();
    await expect(part(page, 'portal-missing')).toContainText(words('state.needs.domain'));
    await expect(part(page, 'portal-identity')).toBeVisible();
    await expect(drawn(page).getByRole('heading', { name: 'Academia Obra Pro' })).toBeVisible();
    await picture(page, 'portal-empty');
    await button(page, words('turnOn.action')).click();
    await expect(field(page, 'portal-domain')).toBeFocused();
    await expect(page.getByText(words('errors.accountName'))).toBeVisible();
    await picture(page, 'portal-errors');
  });

  await test.step('the preview follows what is written, in each language', async () => {
    await field(page, 'portal-domain').selectOption(new URL(urls.portal).host);
    await expect(field(page, 'portal-return')).toHaveValue(`${urls.portal}/sign-in/return`);
    await field(page, 'portal-account').fill('Obra Pro');
    await field(page, 'portal-sign-in').fill(PRODUCT_PAGE);
    await field(page, 'portal-language').selectOption('browser');
    await field(page, 'portal-title').fill('Aprende a sacarle partido');
    await field(page, 'portal-text').fill('Guías y cursos para tu equipo.');
    await button(page, words('welcome.addLink')).click();
    await field(page, 'portal-link-label-0').fill('Ayuda');
    await field(page, 'portal-link-url-0').fill('https://example.com/ayuda');
    await expect(drawn(page).getByRole('heading', { name: 'Aprende a sacarle partido' })).toBeVisible();
    await expect(drawn(page).getByRole('button', { name: 'Entrar con Obra Pro' })).toBeVisible();
    await expect(drawn(page).getByRole('link', { name: 'Ayuda' })).toBeVisible();
    await picture(page, 'portal-written');
    await button(page, words('preview.phone')).click();
    await picture(page, 'portal-written-phone');
    await page.getByRole('tab', { name: words('welcome.languages.en') }).click();
    await field(page, 'portal-title').fill('Make the most of it');
    await expect(drawn(page).getByRole('heading', { name: 'Make the most of it' })).toBeVisible();
    await expect(drawn(page).getByRole('button', { name: 'Sign in with Obra Pro' })).toBeVisible();
    await button(page, words('preview.desktop')).click();
    // ADR-0183: its own colour of the header, which the customer sees below on both sides of the way in.
    const header = page.locator('[data-option="headerColor"]');
    await header.locator('[data-part="customize"]').click();
    await header.locator('[data-part="color-text"]').fill('#0f766e');
    await expect(drawn(page).locator('.art')).toHaveCSS('background-color', HEADER);
  });

  await test.step('leaving asks; without the identity of the customers it is saved, not turned on', async () => {
    await page.getByRole('link', { name: message('dojo.settings.title'), exact: true }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: message('config.unsavedChanges.stay') }).click();
    await button(page, words('turnOn.action')).click();
    await expect(part(page, 'portal-identity')).toBeFocused();
    await button(page, message('config.widget.save')).click();
    await expect(page.getByText(words('saved'))).toBeVisible();
    await expect(part(page, 'portal-unsaved')).toHaveCount(0);
  });

  const sites = await openPortalSites(world, 'Jane Customer');
  undo.push(() => sites.close(), () => world.asAgent.academyPortalsChangeOfProduct(world.productId, { on: false }));
  await test.step('it asks before it is on, and then it is at its address', async () => {
    await page.reload();
    await expect(part(page, 'portal-missing')).toHaveText(words('state.ready'));
    await button(page, words('turnOn.action')).click();
    const question = page.getByRole('dialog');
    await expect(question).toContainText(urls.portal);
    await shot(page, 'portal-turn-on');
    await question.getByRole('button', { name: words('turnOn.submit'), exact: true }).click();
    await expect(question).toHaveCount(0);
    await expect(part(page, 'portal-open')).toHaveAttribute('href', urls.portal);
    await picture(page, 'portal-on');
    await page.goto('/dojo/settings');
    await expect(part(page, 'academy-portal')).toContainText(urls.portal);
    await expect(part(page, 'academy-settings')).toContainText(urls.portal);
    await picture(page, 'portal-settings-on');
  });

  await test.step('a customer enters with the account of the product, and leaves', async () => {
    const context = await browser.newContext({ locale: 'en-US', ignoreHTTPSErrors: true });
    const visitor = await context.newPage();
    await visitor.goto(urls.portal);
    await expect(visitor.getByRole('heading', { name: 'Make the most of it' })).toBeVisible();
    await expect(visitor.locator('.art')).toHaveCSS('background-color', HEADER);
    await visitor.getByRole('button', { name: 'Sign in with Obra Pro' }).click();
    // The line of the menu is in the colour of the header, and the way out behind the three dots of its corner (ADR-0186).
    await expect(visitor.locator('tasuke-academy .cover-top')).toHaveCSS('background-color', HEADER);
    const [options, leave] = [visitor.getByRole('button', { name: 'Options' }), visitor.getByRole('button', { name: 'Sign out' })];
    await expect(leave).toBeHidden();
    await expect(visitor).toHaveURL(`${urls.portal}/`);
    await shot(visitor, 'portal-signed-in');
    await visitor.getByRole('button', { name: /First steps/ }).click(); // the home names it in its topic
    await expect(visitor.getByText('Open your profile.')).toBeVisible();
    expect(new URL(visitor.url()).searchParams.get('tasuke-article')).toBe(articleId);
    await options.click();
    await leave.click();
    await expect(visitor.getByRole('button', { name: 'Sign in with Obra Pro' })).toBeVisible();
    await context.close();
  });

  await test.step('it is turned off, and its address shows nothing of it', async () => {
    await page.goto('/dojo/settings/portal');
    await button(page, words('turnOff.action')).click();
    await page.getByRole('dialog').getByRole('button', { name: words('turnOff.submit'), exact: true }).click();
    await expect(part(page, 'portal-missing')).toBeVisible();
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    expect((await (await context.newPage()).goto(urls.portal))?.status()).toBe(404);
    await context.close();
  });
});

test('a group has a portal of its own, in its tab', async ({ page }) => {
  const [world, other] = [await seedWorkspace(), await seedWorkspace()];
  const admin = await platformAdminClient();
  const { id: groupId } = await admin.productGroupsCreate({ name: `Grupo ${world.prefix}` });
  for (const { productId } of [world, other]) await admin.productGroupsAddMemberTo(groupId, { productId });
  await signIn(page, administrator);

  await page.goto(`/platform/product-groups/${groupId}`);
  await page.getByRole('link', { name: message('platform.productGroups.tabs.portal'), exact: true }).click();
  await expect(page).toHaveURL(/\/portal$/);
  await expect(part(page, 'portal-missing')).toContainText(words('state.needs.domain'));
  await field(page, 'portal-name').fill('Academia del grupo');
  await field(page, 'portal-account').fill('Obra Pro');
  await expect(drawn(page).getByRole('heading', { name: 'Academia del grupo' })).toBeVisible();
  await expect(drawn(page).getByRole('button', { name: 'Entrar con Obra Pro' })).toBeVisible();
  const header = page.locator('[data-option="headerColor"]');
  await header.locator('[data-part="customize"]').click();
  await header.locator('[data-part="color-text"]').fill('#0f766e');
  await expect(drawn(page).locator('.art')).toHaveCSS('background-color', HEADER);
  await picture(page, 'portal-group');
  await button(page, message('config.widget.save')).click();
  await expect(page.getByText(words('saved'))).toBeVisible();
  await page.reload();
  await expect(field(page, 'portal-name')).toHaveValue('Academia del grupo');
  await expect(header.locator('[data-part="color-text"]')).toHaveValue('#0f766e');
});
