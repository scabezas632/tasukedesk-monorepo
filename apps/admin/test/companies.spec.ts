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

    await test.step('renames it, keeping its domain, and a name another company has is refused in words', async () => {
      const taken = `Hooli ${tag()}`;
      await (await platformAdminClient()).companiesCreate({ name: taken });
      await page.reload();
      await companyRow(page, name).getByRole('button', { name: message('config.companies.renameOf', { company: name }) }).click();
      await expect(dialog(page).getByLabel(message('config.name.label'))).toHaveValue(name);
      await dialog(page).getByLabel(message('config.name.label')).fill(taken.toUpperCase());
      await dialog(page).getByRole('button', { name: message('config.companies.renameSubmit') }).click();
      await expect(dialog(page).getByRole('alert')).toHaveText(message('errors.COMPANY_NAME_TAKEN'));
      const renamed = `${name} SA`;
      await dialog(page).getByLabel(message('config.name.label')).fill(renamed);
      await dialog(page).getByRole('button', { name: message('config.companies.renameSubmit') }).click();
      await expect(toast(page, 'config.toast.companyRenamed')).toBeVisible();
      await expect(companyRow(page, renamed)).toContainText(domain);
      await expect(companyRow(page, name).filter({ hasNotText: 'SA' })).toHaveCount(0);
    });

    await test.step('removes the domain after confirming, and the company keeps its name', async () => {
      const renamed = `${name} SA`;
      const chip = companyRow(page, renamed).locator('[data-part="domain"]').filter({ hasText: domain });
      await chip.getByRole('button', { name: message('config.companies.removeDomainOf', { domain, company: renamed }) }).click();
      await expect(dialog(page)).toContainText(message('config.companies.removeDomainText', { domain, company: renamed }));
      await dialog(page).getByRole('button', { name: message('common.cancel') }).click();
      await expect(chip).toBeVisible();
      await chip.getByRole('button', { name: message('config.companies.removeDomainOf', { domain, company: renamed }) }).click();
      await dialog(page).getByRole('button', { name: message('config.companies.removeDomainSubmit') }).click();
      await expect(toast(page, 'config.toast.domainRemoved')).toBeVisible();
      await expect(companyRow(page, renamed)).toContainText(message('config.companies.noDomains'));
      await expect(companyRow(page, renamed)).not.toContainText(domain);
    });

    await test.step('a free e-mail provider cannot identify a company', async () => {
      await companyRow(page, `${name} SA`).getByRole('button', { name: message('config.companies.addDomainOf', { company: `${name} SA` }) }).click();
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

  // A product knows a customer that has a ticket in it, however the ticket was opened (ADR-0032, updated). Linking from a ticket updates THAT ticket at once; the customer's other open
  // tickets follow only when the administrator ticks the box the dialog offers (ADR-0041), and unlinking changes the ticket it is made from only.
  test('the administrator of a product links the customer of a ticket to a company, with or without their other open tickets, and takes them out of it @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const [first, second] = [`Beta ${tag()}`, `Gamma ${tag()}`];
    await (await platformAdminClient()).companiesCreate({ name: first });
    await (await platformAdminClient()).companiesCreate({ name: second });
    const requester = `jane-${tag()}@customers.example.test`; // a domain no company has: the customer starts with none
    const here = await world.openTicket({ body: 'No puedo iniciar sesión desde ayer', subject: 'Sin acceso', requester });
    const other = await world.openTicket({ body: 'Otra vez lo mismo', subject: 'Segundo ticket', requester });
    await signIn(page, world.agent);
    const detail = page.getByRole('region', { name: message('tickets.detail.label') });
    const open = async (number: string): Promise<void> => {
      await page.goto('/inbox');
      await page.getByRole('row').filter({ hasText: number }).getByRole('link', { name: number }).click();
      await expect(detail.locator('[data-part="number"]')).toHaveText(number);
    };
    const contact = (): Locator => detail.locator('[data-part="contact"]');
    const choose = async (label: string): Promise<void> => {
      await detail.locator('[data-part="link-company"]').click();
      await dialog(page).getByLabel(message('tickets.company.label')).selectOption({ label });
      await expect(dialog(page).locator('select option:checked')).toHaveText(label);
    };
    await open(here.number);
    await expect(contact()).toHaveText('Jane Customer');

    await test.step('the dialog says the customer has another open ticket and offers, unticked, to link it too', async () => {
      await choose(first);
      await expect(dialog(page).locator('[data-part="other-open"]')).toHaveText(message('tickets.company.otherOpen', { name: 'Jane Customer', count: 1 }, 1));
      await expect(dialog(page).getByRole('checkbox', { name: message('tickets.company.alsoLink', { company: first }, 1) })).not.toBeChecked();
    });

    await test.step('without ticking it, only this ticket carries the company', async () => {
      await dialog(page).getByRole('button', { name: message('tickets.company.submit') }).click();
      await expect(toast(page, 'config.toast.companyLinked')).toBeVisible();
      await expect(dialog(page)).toBeHidden();
      await expect(contact()).toHaveText(`Jane Customer · ${first}`);
      await open(other.number);
      await expect(contact()).toHaveText('Jane Customer');
    });

    await test.step('ticking it links the other open ticket too', async () => {
      await open(here.number);
      await choose(second);
      await dialog(page).getByRole('checkbox', { name: message('tickets.company.alsoLink', { company: second }, 1) }).check();
      await dialog(page).getByRole('button', { name: message('tickets.company.submit') }).click();
      await expect(toast(page, 'config.toast.companyLinkedMany')).toBeVisible();
      await expect(contact()).toHaveText(`Jane Customer · ${second}`);
      await open(other.number);
      await expect(contact()).toHaveText(`Jane Customer · ${second}`);
    });

    await test.step('taking them out of the company changes this ticket only, and the dialog says so', async () => {
      await open(here.number);
      await choose(message('tickets.company.none'));
      await expect(dialog(page).getByRole('checkbox')).toHaveCount(0);
      await expect(dialog(page).locator('[data-part="other-open"]')).toContainText(message('tickets.company.unlinkOnlyThis'));
      await dialog(page).getByRole('button', { name: message('tickets.company.submit') }).click();
      await expect(toast(page, 'config.toast.companyUnlinked')).toBeVisible();
      await expect(contact()).toHaveText('Jane Customer');
      await open(other.number);
      await expect(contact()).toHaveText(`Jane Customer · ${second}`);
    });
  });

  test('a customer with no other open ticket is not asked anything', async ({ page }) => {
    const world = await seedWorkspace();
    const name = `Delta ${tag()}`;
    await (await platformAdminClient()).companiesCreate({ name });
    const only = await world.openTicket({ body: 'Una sola consulta', subject: 'Único', requester: `solo-${tag()}@customers.example.test` });
    await signIn(page, world.agent);
    await page.getByRole('row').filter({ hasText: only.number }).getByRole('link', { name: only.number }).click();
    const detail = page.getByRole('region', { name: message('tickets.detail.label') });
    await detail.locator('[data-part="link-company"]').click();
    await dialog(page).getByLabel(message('tickets.company.label')).selectOption({ label: name });
    await expect(dialog(page).getByRole('checkbox')).toHaveCount(0);
    await expect(dialog(page).locator('[data-part="other-open"]')).toHaveCount(0);
    await dialog(page).getByRole('button', { name: message('tickets.company.submit') }).click();
    await expect(detail.locator('[data-part="contact"]')).toHaveText(`Jane Customer · ${name}`);
  });
});
