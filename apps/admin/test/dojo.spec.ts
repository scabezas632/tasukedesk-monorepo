import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { dojoPersonOf } from './support/dojo';
import { message } from './support/messages';
import { picture } from './support/pictures';
import { agent as administrator } from './support/ports';
import { openRowMenu } from './support/row-actions';
import { seedWorkspace, signIn } from './support/seed';

/** ADR-0170 §8, §9: Tasuke Dojo beside Desk, and who sees which. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const switcher = (page: Page) => page.getByRole('navigation', { name: message('shell.applications.label') });
const brand = (page: Page, application: 'desk' | 'dojo') => page.getByRole('button', { name: message('shell.applications.switch', { application: message(`shell.applications.${application}`) }), exact: true });
/** A picture of the screen as it is, menu open included: `picture` resizes, which closes it. */
const shot = async (page: Page, name: string) => {
  if (process.env.E2E_SCREENSHOTS === '1') await page.screenshot({ path: fileURLToPath(new URL(`../.impeccable/review/${name}.png`, import.meta.url)), animations: 'disabled' });
};
const change = async (page: Page, from: 'desk' | 'dojo', to: 'desk' | 'dojo') => {
  await brand(page, from).click();
  await switcher(page).locator(`[data-part="application-${to}"]`).click();
};
const menu = (page: Page) => page.getByRole('navigation', { name: message('shell.nav.label') });
const productInUse = (page: Page) => page.locator('[data-part="switcher-name"]');
const articles = (page: Page) => page.getByRole('heading', { level: 1, name: message('dojo.articles.title') });

test('who only has Dojo lands there, sees nothing of Desk and is taken back from its addresses @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  const ticket = await world.openTicket({ body: 'No puedo entrar', subject: `Secreto ${world.prefix}` });
  await signIn(page, await dojoPersonOf(world, 'Marta', 'AUTHOR'), /\/dojo$/);

  await expect(articles(page)).toBeVisible();
  await expect(productInUse(page)).toHaveText(`Producto ${world.prefix}`);
  await expect(menu(page).getByRole('link')).toHaveText([message('shell.dojo.articles')]);
  await expect(page.locator('[data-part="applications"]')).toHaveCount(0);
  await picture(page, 'dojo-writer');

  for (const address of ['/inbox', `/inbox/${ticket.id}`, '/contacts', '/product/topics', '/platform/agents']) {
    await page.goto(address);
    await expect(page).toHaveURL(/\/dojo$/);
    await expect(articles(page)).toBeVisible();
    await expect(page.getByText(`Secreto ${world.prefix}`)).toHaveCount(0);
  }
  await page.goto('/profile');
  await expect(menu(page).getByRole('link')).toHaveText([message('shell.dojo.articles')]);
});

test('who has Desk goes from one application to the other and keeps the product @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const [first, second] = await Promise.all([seedWorkspace(), seedWorkspace()]);
  const admin = await platformAdminClient();
  await admin.agentsGrantRole(first.agent.id, second.productId, { role: 'AGENT' });
  await signIn(page, first.agent);
  for (const world of [first, second]) {
    await page.locator('[data-part="trigger"]').click();
    await page.getByRole('option', { name: `Producto ${world.prefix}` }).click();
    await expect(productInUse(page)).toHaveText(`Producto ${world.prefix}`);
    await brand(page, 'desk').click();
    await expect(switcher(page)).toContainText(message('shell.applications.stays', { product: `Producto ${world.prefix}` }));
    await switcher(page).locator('[data-part="application-dojo"]').click();
    await expect(articles(page)).toBeVisible();
    await expect(productInUse(page)).toHaveText(`Producto ${world.prefix}`);
    await change(page, 'dojo', 'desk');
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(productInUse(page)).toHaveText(`Producto ${world.prefix}`);
  }
  await picture(page, 'desk-with-switcher');
  await page.goto('/dojo');
  await expect(articles(page)).toBeVisible();
  await picture(page, 'dojo');
});

test('the brand opens the applications at a desk and in the bar of a phone, fits at 320 px and gives the focus back @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  await signIn(page, world.agent);
  await page.goto('/dojo');
  await expect(articles(page)).toBeVisible();
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await brand(page, 'dojo').click();
    await expect(switcher(page).getByRole('link')).toHaveCount(2);
    await expect(switcher(page)).toBeInViewport({ ratio: 1 });
    // Above the page and out of the rail, which scrolls and is narrower than it.
    const onTop = await switcher(page).evaluate((menu) => {
      const box = menu.getBoundingClientRect();
      return menu.contains(document.elementFromPoint(box.right - 24, box.top + box.height / 2));
    });
    expect(onTop, 'the menu is not clipped by the rail').toBe(true);
    await shot(page, `switcher-desk-${theme}`);
    await page.keyboard.press('Escape');
    await expect(switcher(page)).toHaveCount(0);
    await expect(brand(page, 'dojo')).toBeFocused();
  }
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'switcher-closed-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await shot(page, 'switcher-closed');

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 });
    const bar = page.locator('header');
    await expect(brand(page, 'dojo')).toBeInViewport({ ratio: 1 });
    await expect(bar.locator('[data-part="bell"], .topbar__bell').first()).toBeInViewport({ ratio: 1 });
    await expect(bar.locator(`[title="Producto ${world.prefix}"]`)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `no sideways scroll at ${width}`).toBe(0);
    await shot(page, `switcher-bar-${width}`);
    await brand(page, 'dojo').click();
    await expect(switcher(page)).toBeInViewport({ ratio: 1 });
    await shot(page, `switcher-phone-${width}`);
    await page.locator('[data-part="application-ground"]').click({ position: { x: 5, y: 500 } });
    await expect(switcher(page)).toHaveCount(0);
  }
  await page.getByRole('button', { name: message('shell.menu') }).click();
  await expect(menu(page)).toBeVisible();
  await expect(brand(page, 'dojo'), 'the drawer does not repeat the switcher').toHaveCount(1);
  await shot(page, 'switcher-drawer');
});

test('the administrator gives, changes and removes a role of Dojo in «Personas», and the one of Desk stays @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  const admin = await platformAdminClient();
  const name = `Olga ${world.prefix}`;
  const { id } = await admin.agentsRegister({ displayName: name });
  await admin.agentsLinkIdentity(id, { provider: administrator.provider, subject: `e2e-olga-${world.prefix.toLowerCase()}` });
  await admin.agentsGrantRole(id, world.productId, { role: 'AGENT' });
  await signIn(page, administrator);
  await page.goto('/platform/agents');
  const row = page.getByRole('row').filter({ hasText: name });
  const product = `Producto ${world.prefix}`;
  await expect(row.locator('[data-part="role"]')).toContainText(message('platform.roles.AGENT'));

  await row.getByRole('button', { name: message('platform.agents.grantRoleOf', { name }) }).click();
  const grant = page.getByRole('dialog', { name: message('platform.agents.grantTitle', { name }) });
  await grant.getByRole('radio', { name: new RegExp(`^${message('shell.applications.dojo')}\\b`) }).check();
  await grant.getByLabel(message('platform.agents.productLabel')).selectOption({ label: product });
  await grant.getByRole('button', { name: message('platform.agents.grantSubmit') }).click();
  // Both applications at once: the role of Desk stays beside the new one of Dojo.
  await expect(row.locator('[data-part="application"]')).toHaveText([message('shell.applications.desk'), message('shell.applications.dojo')]);
  await expect(row.locator('[data-part="role"]')).toContainText([message('platform.roles.AGENT'), message('platform.roles.AUTHOR')]);

  await page.getByLabel(message('platform.agents.application'), { exact: true }).selectOption('dojo');
  await page.getByLabel(message('platform.agents.filter'), { exact: true }).selectOption({ label: product });
  await expect(page.getByRole('row').filter({ hasText: world.agent.displayName })).toContainText(message('platform.roles.PRODUCT_ADMIN'));
  await expect(row).toBeVisible();
  await page.getByRole('searchbox', { name: message('platform.agents.search') }).fill(name.toLowerCase());
  await expect(page.locator('tbody').getByRole('row')).toHaveCount(1);
  expect(page.url(), 'the text of a search never travels in the address').not.toContain('olga');
  await picture(page, 'personas-dojo');

  await row.getByRole('button', { name: message('platform.agents.changeRoleOf', { name, product, role: message('platform.roles.AUTHOR') }) }).click();
  const change = page.getByRole('dialog', { name: message('platform.agents.changeRoleTitle', { name, product }) });
  await change.getByRole('radio', { name: new RegExp(`^${message('platform.roles.EDITOR')}\\b`) }).check();
  await change.getByRole('button', { name: message('platform.agents.changeRoleSubmit') }).click();
  await expect(row.locator('[data-part="role"]').last()).toContainText(message('platform.roles.EDITOR'));

  await row.getByRole('button', { name: message('platform.agents.revokeRoleOf', { name, product, role: message('platform.roles.EDITOR') }) }).click();
  await page.getByRole('dialog').getByRole('button', { name: message('platform.agents.revokeSubmit') }).click();
  await expect(row).toHaveCount(0); // the filter lists who has a role in Dojo in this product
  await page.getByLabel(message('platform.agents.application'), { exact: true }).selectOption('');
  await expect(row.locator('[data-part="role"]')).toContainText([message('platform.roles.AGENT')]);
  await picture(page, 'personas-desk');
});

test('pictures of «Personas» with one role, several products, both applications, a product administrator and who cannot sign in', async ({ page }) => {
  test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are taken on request (E2E_SCREENSHOTS=1)');
  test.setTimeout(120_000);
  const [world, second] = await Promise.all([seedWorkspace(), seedWorkspace()]);
  const admin = await platformAdminClient();
  const register = async (name: string, signsIn = true): Promise<string> => {
    const { id } = await admin.agentsRegister({ displayName: `${name} ${world.prefix}` });
    if (signsIn) await admin.agentsLinkIdentity(id, { provider: administrator.provider, subject: `e2e-${id}` });
    return id;
  };
  await admin.agentsGrantRole(await register('Ana'), world.productId, { role: 'SUPERVISOR' });
  const bruno = await register('Bruno');
  await admin.agentsGrantRole(bruno, world.productId, { role: 'AGENT' });
  await admin.agentsGrantRole(bruno, second.productId, { role: 'VIEWER' });
  await admin.agentsGrantKnowledgeRole(bruno, world.productId, { role: 'EDITOR' });
  await admin.agentsGrantKnowledgeRole(bruno, second.productId, { role: 'AUTHOR' });
  await admin.agentsGrantRole(await register('Carla'), world.productId, { role: 'PRODUCT_ADMIN' });
  await register('Dora', false);
  await admin.agentsDeactivate(await register('Elena'));
  await signIn(page, administrator);
  await page.goto('/platform/agents');
  await page.getByRole('searchbox', { name: message('platform.agents.search') }).fill(world.prefix);
  await expect(page.locator('tbody').getByRole('row')).toHaveCount(5);
  await picture(page, 'personas-list');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: message('platform.agents.filters'), exact: true }).click();
  await shot(page, 'personas-filters-mobile');
  await page.setViewportSize({ width: 1280, height: 720 });

  const ana = page.getByRole('row').filter({ hasText: `Ana ${world.prefix}` });
  await ana.getByRole('button', { name: message('platform.agents.grantRoleOf', { name: `Ana ${world.prefix}` }) }).click();
  await expect(page.getByRole('dialog').locator('[data-part="role-choice"]')).toBeVisible();
  await picture(page, 'personas-grant');
  await page.keyboard.press('Escape');
  await openRowMenu(ana, message('platform.agents.moreActionsOf', { name: `Ana ${world.prefix}` }));
  await shot(page, 'personas-menu');
});

test('the administrator of the product turns the suggestions of the widget on, names its academy, lets its certificates be public and shows companies their progress, and nobody else has that page @critical', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  await signIn(page, world.agent);
  await page.goto('/dojo');
  await menu(page).getByRole('link', { name: message('shell.dojo.settings') }).click();
  await expect(page).toHaveURL(/\/dojo\/settings$/);
  await expect(menu(page).locator('[aria-current="page"]')).toHaveText([message('shell.dojo.settings')]);
  const suggestions = page.getByRole('switch', { name: message('dojo.settings.suggestions.label') });
  await expect(suggestions).not.toBeChecked();
  await picture(page, 'dojo-settings');
  await suggestions.click();
  await expect(page.getByText(message('dojo.settings.suggestions.on'))).toBeVisible();
  await expect(suggestions).toBeChecked();
  const name = page.getByLabel(message('dojo.settings.academy.label'));
  await name.fill('Academia Obralia');
  await name.press('Enter');
  await expect(page.getByText(message('dojo.settings.academy.saved'))).toBeVisible();
  const certificates = page.getByRole('switch', { name: message('dojo.settings.certificates.label') });
  await expect(certificates).not.toBeChecked();
  await certificates.press('Space');
  await expect(page.getByText(message('dojo.settings.certificates.on'))).toBeVisible();
  await expect(certificates).toBeFocused(); // while it was sent, too
  const companies = page.getByRole('switch', { name: message('dojo.settings.companies.label') });
  await expect(companies).not.toBeChecked();
  await companies.press('Space');
  await expect(page.getByText(message('dojo.settings.companies.on'))).toBeVisible();
  await page.reload();
  await expect(suggestions).toBeChecked();
  await expect(name).toHaveValue('Academia Obralia');
  await expect(certificates).toBeChecked();
  await expect(companies).toBeChecked();
  await picture(page, 'dojo-settings-on');

  const other = await (await browser.newContext({ locale: 'es-ES', timezoneId: 'UTC' })).newPage();
  await signIn(other, await dojoPersonOf(world, 'Marta', 'AUTHOR'), /\/dojo$/);
  await expect(menu(other).getByRole('link')).toHaveText([message('shell.dojo.articles')]);
  await other.goto('/dojo/settings');
  await expect(other.getByText(message('config.forbidden.title'))).toBeVisible();
  await expect(other.getByRole('switch')).toHaveCount(0);
});
