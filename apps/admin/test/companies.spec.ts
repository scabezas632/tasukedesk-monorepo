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

  // The API links a customer only when a token of the product has identified them (ADR-0032), which a browser test cannot arrange (the product's customer keys must be public). The
  // success path is covered by the BFF, store, dialog and detail tests; here the real API's refusal for a customer opened by the product's backend is said in words.
  test('the administrator of a product is told in words when the customer of a ticket cannot be linked yet @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const other = `Beta ${tag()}`;
    await (await platformAdminClient()).companiesCreate({ name: other });
    const { number } = await world.openTicket({ body: 'No puedo iniciar sesión desde ayer', subject: 'Sin acceso' });
    await signIn(page, world.agent);
    await page.getByRole('row').filter({ hasText: number }).getByRole('link', { name: number }).click();
    const detail = page.getByRole('region', { name: message('tickets.detail.label') });
    await expect(detail.locator('[data-part="number"]')).toHaveText(number);

    await detail.locator('[data-part="link-company"]').click();
    await dialog(page).getByLabel(message('tickets.company.label')).selectOption({ label: other });
    await dialog(page).getByRole('button', { name: message('tickets.company.submit') }).click();
    await expect(dialog(page).getByRole('alert')).toHaveText(message('errors.CONTACT_NOT_FOUND'));
    await expect(dialog(page).getByLabel(message('tickets.company.label'))).toHaveValue(/.+/); // the choice is kept
    await dialog(page).getByRole('button', { name: message('common.cancel') }).click();
    await expect(detail.locator('[data-part="contact"]')).not.toContainText(other);
  });
});
