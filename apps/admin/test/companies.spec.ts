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

  // A product knows a customer that has a ticket in it, however the ticket was opened (ADR-0032, updated): the customer of a ticket opened by the product's backend is linkable. The ticket
  // keeps the company the customer had when it was opened, so the effect shows on the NEXT ticket of the same customer.
  test('the administrator of a product links the customer of a ticket to a company and takes them out of it @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const other = `Beta ${tag()}`;
    await (await platformAdminClient()).companiesCreate({ name: other });
    const requester = `jane-${tag()}@customers.example.test`; // a domain no company has: the customer starts with none
    const first = await world.openTicket({ body: 'No puedo iniciar sesión desde ayer', subject: 'Sin acceso', requester });
    await signIn(page, world.agent);
    await page.getByRole('row').filter({ hasText: first.number }).getByRole('link', { name: first.number }).click();
    const detail = page.getByRole('region', { name: message('tickets.detail.label') });
    await expect(detail.locator('[data-part="number"]')).toHaveText(first.number);
    await expect(detail.locator('[data-part="contact"]')).toHaveText('Jane Customer');

    const contactOfNext = async (subject: string): Promise<string> => {
      const next = await world.openTicket({ body: 'Otra vez lo mismo', subject, requester });
      await page.goto('/inbox');
      await page.getByRole('row').filter({ hasText: next.number }).getByRole('link', { name: next.number }).click();
      await expect(detail.locator('[data-part="number"]')).toHaveText(next.number);
      return detail.locator('[data-part="contact"]').innerText();
    };

    await test.step('links the customer to a company, chosen by name', async () => {
      await detail.locator('[data-part="link-company"]').click();
      await dialog(page).getByLabel(message('tickets.company.label')).selectOption({ label: other });
      await expect(dialog(page).locator('select option:checked')).toHaveText(other);
      await dialog(page).getByRole('button', { name: message('tickets.company.submit') }).click();
      await expect(toast(page, 'config.toast.companyLinked')).toBeVisible();
      await expect(dialog(page)).toBeHidden();
    });

    await test.step('their next ticket carries the company', async () => {
      expect(await contactOfNext('Segundo ticket')).toBe(`Jane Customer · ${other}`);
    });

    await test.step('takes them out of it, and the ticket after that carries none', async () => {
      await detail.locator('[data-part="link-company"]').click();
      await dialog(page).getByLabel(message('tickets.company.label')).selectOption({ label: message('tickets.company.none') });
      await dialog(page).getByRole('button', { name: message('tickets.company.submit') }).click();
      await expect(toast(page, 'config.toast.companyUnlinked')).toBeVisible();
      expect(await contactOfNext('Tercer ticket')).toBe('Jane Customer');
    });
  });
});
