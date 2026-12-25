import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { dojoPersonOf } from './support/dojo';
import { message } from './support/messages';
import { picture } from './support/pictures';
import { agent as administrator } from './support/ports';
import { seedWorkspace, signIn } from './support/seed';

/** ADR-0170 §8, §9: Tasuke Dojo beside Desk, and who sees which. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const switcher = (page: Page) => page.getByRole('navigation', { name: message('shell.applications.label') });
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
  await expect(switcher(page)).toHaveCount(0);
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
    await expect(productInUse(page)).toHaveText(world.prefix);
    await switcher(page).getByRole('link', { name: message('shell.applications.dojo') }).click();
    await expect(articles(page)).toBeVisible();
    await expect(productInUse(page)).toHaveText(`Producto ${world.prefix}`);
    await switcher(page).getByRole('link', { name: message('shell.applications.desk') }).click();
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(productInUse(page)).toHaveText(world.prefix);
  }
  await picture(page, 'desk-with-switcher');
  await page.goto('/dojo');
  await expect(articles(page)).toBeVisible();
  await picture(page, 'dojo');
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

  await page.getByRole('tab', { name: message('shell.applications.dojo') }).click();
  await expect(row.locator('[data-part="no-roles"]')).toHaveText(message('platform.agents.noRolesDojo'));
  await row.getByRole('button', { name: message('platform.agents.grantRoleOf', { name }) }).click();
  const grant = page.getByRole('dialog', { name: message('platform.agents.grantTitleDojo', { name }) });
  await grant.getByLabel(message('platform.agents.productLabel')).selectOption({ label: product });
  await grant.getByRole('button', { name: message('platform.agents.grantSubmit') }).click();
  await expect(row.locator('[data-part="role"]')).toContainText(message('platform.roles.AUTHOR'));

  await page.getByLabel(message('platform.agents.filter'), { exact: true }).selectOption({ label: product });
  await expect(page.getByRole('row').filter({ hasText: world.agent.displayName })).toContainText(message('platform.roles.PRODUCT_ADMIN'));
  await expect(row).toBeVisible();
  await picture(page, 'personas-dojo');

  await row.getByRole('button', { name: message('platform.agents.changeRoleOf', { name, product, role: message('platform.roles.AUTHOR') }) }).click();
  const change = page.getByRole('dialog', { name: message('platform.agents.changeRoleTitle', { name, product }) });
  await change.getByLabel(message('platform.agents.roleLabel')).selectOption({ label: message('platform.roles.EDITOR') });
  await change.getByRole('button', { name: message('platform.agents.changeRoleSubmit') }).click();
  await expect(row.locator('[data-part="role"]')).toContainText(message('platform.roles.EDITOR'));

  await row.getByRole('button', { name: message('platform.agents.revokeRoleOf', { name, product, role: message('platform.roles.EDITOR') }) }).click();
  await page.getByRole('dialog').getByRole('button', { name: message('platform.agents.revokeSubmit') }).click();
  await expect(row).toHaveCount(0); // the filter lists who has a role in Dojo in this product
  await page.getByRole('tab', { name: message('shell.applications.desk') }).click();
  await expect(row.locator('[data-part="role"]')).toContainText(message('platform.roles.AGENT'));
  await picture(page, 'personas-desk');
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
