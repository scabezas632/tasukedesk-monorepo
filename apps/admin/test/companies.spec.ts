import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { agent } from './support/ports';
import { seedWorkspace, signIn } from './support/seed';

const dialog = (page: Page): Locator => page.getByRole('dialog');
const toast = (page: Page, key: string): Locator => page.getByRole('status').filter({ hasText: message(key) });
const tag = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const companyRow = (page: Page, name: string): Locator => page.getByRole('row').filter({ hasText: name });

test.describe('the companies', () => {
  test('a platform administrator creates a company and gives it a domain; a name that is taken is refused in words @critical', async ({ page }) => {
    const name = `Initech ${tag()}`;
    const domain = `initech-${tag()}.test`;
    await signIn(page, agent);

    await test.step('the directory is in the rail, whatever the product', async () => {
      await page.locator('[data-part="directory-section"]').getByRole('link', { name: message('shell.directory.companies') }).click();
      await expect(page.getByRole('heading', { name: message('config.companies.title'), level: 1 })).toBeVisible();
      await expect(page.locator('[data-part="read-only"]')).toHaveCount(0);
    });

    await test.step('creates it', async () => {
      await page.getByRole('button', { name: message('config.companies.add') }).click();
      await dialog(page).getByLabel(message('config.name.label')).fill(name);
      await dialog(page).getByRole('button', { name: message('config.companies.createSubmit') }).click();
      await expect(toast(page, 'config.toast.companyCreated')).toBeVisible();
      await expect(companyRow(page, name)).toContainText(message('config.companies.noDomains'));
    });

    await test.step('gives it a domain', async () => {
      await companyRow(page, name).getByRole('button', { name: message('config.companies.addDomainOf', { company: name }) }).click();
      await dialog(page).getByLabel(message('config.companies.domainLabel')).fill(domain);
      await dialog(page).getByRole('button', { name: message('config.companies.domainSubmit') }).click();
      await expect(toast(page, 'config.toast.domainAdded')).toBeVisible();
      await expect(companyRow(page, name)).toContainText(domain);
    });

    await test.step('the same name cannot be created twice, and the API says why in words', async () => {
      await page.getByRole('button', { name: message('config.companies.add') }).click();
      await dialog(page).getByLabel(message('config.name.label')).fill(name);
      await dialog(page).getByRole('button', { name: message('config.companies.createSubmit') }).click();
      await expect(dialog(page).getByRole('alert')).toHaveText(message('errors.COMPANY_NAME_TAKEN'));
      await dialog(page).getByRole('button', { name: message('common.cancel') }).click();
    });

    await test.step('a free e-mail provider cannot identify a company', async () => {
      await companyRow(page, name).getByRole('button', { name: message('config.companies.addDomainOf', { company: name }) }).click();
      await dialog(page).getByLabel(message('config.companies.domainLabel')).fill('gmail.com');
      await dialog(page).getByRole('button', { name: message('config.companies.domainSubmit') }).click();
      await expect(dialog(page).getByRole('alert')).toHaveText(message('errors.FREE_EMAIL_DOMAIN_NOT_ALLOWED'));
    });
  });

  test('an agent of a product reads the registry and cannot change it', async ({ page }) => {
    const world = await seedWorkspace({ companyName: `Acme ${tag()}` });
    const company = (await (await platformAdminClient()).companiesRead(world.company)).name;
    await signIn(page, world.agent);
    await page.locator('[data-part="directory-section"]').getByRole('link', { name: message('shell.directory.companies') }).click();
    await expect(companyRow(page, company)).toBeVisible();
    await expect(page.locator('[data-part="read-only"]')).toHaveText(message('config.companies.readOnly'));
    await expect(page.getByRole('button', { name: message('config.companies.add') })).toHaveCount(0);
    await expect(page.getByRole('button', { name: message('config.companies.addDomain') })).toHaveCount(0);
  });
});
