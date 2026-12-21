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

/** The opacity of a color as the browser serializes it: rgb(r, g, b), rgba(r, g, b, a) or color(srgb r g b / a); a keyword (`transparent`) or anything unreadable is 0. */
function alphaOf(color: string): number {
  if (color === 'transparent') return 0;
  const slash = /\/\s*([\d.]+%?)\s*\)$/.exec(color);
  const comma = /^rgba\(.*,\s*([\d.]+)\)$/.exec(color);
  const raw = slash?.[1] ?? comma?.[1];
  if (raw === undefined) return /^(rgb\(|color\()/.test(color) ? 1 : 0;
  return raw.endsWith('%') ? Number.parseFloat(raw) / 100 : Number.parseFloat(raw);
}

test.describe('the companies', () => {
  test('a platform administrator creates a company and gives it a domain; a name that is taken is refused in words @critical', async ({ page }) => {
    const name = `Initech ${tag()}`;
    const domain = `initech-${tag()}.test`;
    await signIn(page, agent);

    await test.step('the rail says where the agent is in full, even on the screens of the platform that belong to no product', async () => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto('/companies');
      const name = page.locator('[data-part="switcher-name"]');
      await expect(name).toHaveText(message('shell.switcher.platform'));
      const clipped = await name.evaluate((element) => element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight + 1);
      expect(clipped, 'the name of the place is cut').toBe(false);
    });

    await test.step('the directory is in the rail, whatever the product', async () => {
      await page.locator('[data-part="directory-section"]').getByRole('link', { name: message('shell.directory.companies') }).click();
      await expect(page.getByRole('heading', { name: message('config.companies.title'), level: 1 })).toBeVisible();
      await expect(page.locator('[data-part="read-only"]')).toHaveCount(0);
    });

    await test.step('creates it', async () => {
      await page.getByRole('button', { name: message('config.companies.add') }).click();
      await dialog(page).getByLabel(message('config.name.label')).fill(name);
      // The page behind a dialog is dimmed by the scrim token (resolved on the backdrop itself, which does not always inherit custom properties).
      const scrim = await dialog(page).evaluate((element) => getComputedStyle(element, '::backdrop').backgroundColor);
      expect(alphaOf(scrim), `the scrim resolves to ${scrim}`).toBeGreaterThan(0); // any resolved color that is not transparent: rgb(), rgba() or color(srgb ...) from a color-mix
      await dialog(page).getByRole('button', { name: message('config.companies.createSubmit') }).click();
      await expect(toast(page, 'config.toast.companyCreated')).toBeVisible();
      await expect(companyRow(page, name)).toContainText(message('config.companies.noDomains'));
    });

    // Renaming and the domains live in «Configuración» on the page of the company; the list keeps creating.
    const settings = page.locator('[data-part="company-settings"]');
    await test.step('the list offers no renaming and no domains; the page of the company does, in «Configuración»', async () => {
      await expect(companyRow(page, name).getByRole('button')).toHaveCount(0);
      await companyRow(page, name).getByRole('link', { name }).click();
      await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
      const settingsTab = page.getByRole('tab', { name: message('companies.tabs.settings') });
      await settingsTab.click();
      await expect(settingsTab).toHaveAttribute('aria-selected', 'true'); // the only tab of an admin without a product role, so the address may carry no tab
      await expect(settings.locator('[data-part="no-domains"]')).toHaveText(message('config.companies.noDomains'));
    });

    await test.step('gives it a domain', async () => {
      await settings.getByRole('button', { name: message('config.companies.addDomainOf', { company: name }) }).click();
      await dialog(page).getByLabel(message('config.companies.domainLabel')).fill(domain);
      await dialog(page).getByRole('button', { name: message('config.companies.domainSubmit') }).click();
      await expect(toast(page, 'config.toast.domainAdded')).toBeVisible();
      await expect(settings.locator('[data-part="domain"]')).toHaveText([domain]);
      await expect(page.locator('.company__domains [data-part="domain"]')).toHaveText([domain]); // the header follows
    });

    await test.step('renames it, keeping its domain, and a name another company has is refused in words', async () => {
      const taken = `Hooli ${tag()}`;
      await (await platformAdminClient()).companiesCreate({ name: taken });
      await settings.getByRole('button', { name: message('config.companies.renameOf', { company: name }) }).click();
      await expect(dialog(page).getByLabel(message('config.name.label'))).toHaveValue(name);
      await dialog(page).getByLabel(message('config.name.label')).fill(taken.toUpperCase());
      await dialog(page).getByRole('button', { name: message('config.companies.renameSubmit') }).click();
      await expect(dialog(page).getByRole('alert')).toHaveText(message('errors.COMPANY_NAME_TAKEN'));
      const renamed = `${name} SA`;
      await dialog(page).getByLabel(message('config.name.label')).fill(renamed);
      await dialog(page).getByRole('button', { name: message('config.companies.renameSubmit') }).click();
      await expect(toast(page, 'config.toast.companyRenamed')).toBeVisible();
      await expect(page.getByRole('heading', { name: renamed, level: 1 })).toBeVisible();
      await expect(settings.locator('[data-part="domain"]')).toHaveText([domain]);
    });

    await test.step('removes the domain after confirming, and the company keeps its name', async () => {
      const renamed = `${name} SA`;
      const chip = settings.locator('[data-part="domain"]').filter({ hasText: domain });
      await chip.getByRole('button', { name: message('config.companies.removeDomainOf', { domain, company: renamed }) }).click();
      await expect(dialog(page)).toContainText(message('config.companies.removeDomainText', { domain, company: renamed }));
      await dialog(page).getByRole('button', { name: message('common.cancel') }).click();
      await expect(chip).toBeVisible();
      await chip.getByRole('button', { name: message('config.companies.removeDomainOf', { domain, company: renamed }) }).click();
      await dialog(page).getByRole('button', { name: message('config.companies.removeDomainSubmit') }).click();
      await expect(toast(page, 'config.toast.domainRemoved')).toBeVisible();
      await expect(settings.locator('[data-part="no-domains"]')).toHaveText(message('config.companies.noDomains'));
      await expect(page.getByRole('heading', { name: renamed, level: 1 })).toBeVisible();
    });

    await test.step('a free e-mail provider cannot identify a company', async () => {
      await settings.getByRole('button', { name: message('config.companies.addDomainOf', { company: `${name} SA` }) }).click();
      await dialog(page).getByLabel(message('config.companies.domainLabel')).fill('gmail.com');
      await dialog(page).getByRole('button', { name: message('config.companies.domainSubmit') }).click();
      await expect(dialog(page).getByRole('alert')).toHaveText(message('errors.FREE_EMAIL_DOMAIN_NOT_ALLOWED'));
      await dialog(page).getByRole('button', { name: message('common.cancel') }).click();
    });

    await test.step('the list shows the new name with the way to its page', async () => {
      await page.locator('[data-part="back"]').click();
      await expect(companyRow(page, `${name} SA`)).toBeVisible();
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
    await expect(page.locator('[data-part="company-suggestions"]')).toHaveCount(0); // ADR-0092 §3: the suggestions are the organization administrator's only
  });

  // ADR-0092 §3, §6: a domain no company has, with contacts without company, is suggested to the organization's administrator: the domain and a count, nothing else. Dismissed ones
  // are listed apart and can be restored; creating a company from one proposes the first label as the name and adds the domain with the registry's usual calls.
  test('the administrator of the organization dismisses, restores and creates a company from a suggested domain @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const label = `northwind-${tag()}`;
    const domain = `${label}.test`;
    await world.openTicket({ body: 'No puedo entrar', requester: `ana@${domain}`, requesterName: 'Ana' });
    await world.openTicket({ body: 'Tampoco yo', requester: `luis@${domain}`, requesterName: 'Luis' });
    const admin = await platformAdminClient();
    // The read model follows the contacts through the outbox, a moment after the tickets open: wait for the API to count them (bounded polling, no fixed sleep).
    await expect
      .poll(async () => {
        let cursor: string | undefined;
        do {
          const page = await admin.companySuggestionsList({ limit: 100, ...(cursor === undefined ? {} : { cursor }) });
          const found = page.items.find((item) => item.domain === domain);
          if (found !== undefined) return found.contactCount;
          cursor = page.nextCursor ?? undefined;
        } while (cursor !== undefined);
        return 0;
      }, { timeout: 20_000 })
      .toBe(2);

    await signIn(page, agent);
    await page.goto('/companies');
    const section = page.locator('[data-part="company-suggestions"]');
    const suggestion = section.locator('[data-part="suggestion"]').filter({ hasText: domain });
    const tab = (key: string): Locator => section.getByRole('tab', { name: message(key) });
    /** The list is by count, a page at a time: a domain with few contacts may be on a later page. */
    const reveal = async (): Promise<void> => {
      for (let pages = 0; pages < 20 && (await suggestion.count()) === 0 && (await section.locator('[data-part="load-more"]').count()) > 0; pages += 1) {
        await section.locator('[data-part="load-more"]').click();
        await expect.poll(() => section.locator('[data-part="load-more"][aria-busy="true"]').count()).toBe(0);
      }
    };

    await test.step('says how many contacts of the domain have no company, and nothing else about them', async () => {
      await reveal();
      await expect(suggestion.locator('[data-part="suggestion-text"]')).toHaveText(message('config.companies.suggestions.count', { count: 2, domain }, 2));
      await expect(suggestion).not.toContainText('Ana');
      await expect(suggestion.getByRole('link')).toHaveCount(0);
    });

    await test.step('dismisses it, and lists it apart with the way to restore it', async () => {
      await suggestion.getByRole('button', { name: message('config.companies.suggestions.dismissOf', { domain }) }).click();
      await expect(toast(page, 'config.toast.suggestionDismissed')).toBeVisible();
      await expect(suggestion).toHaveCount(0);
      await tab('config.companies.suggestions.tabs.dismissed').click();
      await reveal();
      await suggestion.getByRole('button', { name: message('config.companies.suggestions.restoreOf', { domain }) }).click();
      await expect(toast(page, 'config.toast.suggestionRestored')).toBeVisible();
      await expect(suggestion).toHaveCount(0);
      await tab('config.companies.suggestions.tabs.suggested').click();
      await reveal();
      await expect(suggestion).toBeVisible();
    });

    const name = `Northwind ${tag()}`;
    await test.step('creates the company with the proposed name edited and the domain, after saying what adding the domain does', async () => {
      await suggestion.getByRole('button', { name: message('config.companies.suggestions.createOf', { domain }) }).click();
      await expect(dialog(page).getByLabel(message('config.name.label'))).toHaveValue(label.charAt(0).toUpperCase() + label.slice(1));
      await expect(dialog(page).getByLabel(message('config.companies.domainLabel'))).toHaveValue(domain);
      await expect(dialog(page).locator('[data-part="domain-link-notice"]')).toHaveText(message('config.companies.domainLinkNotice'));
      await dialog(page).getByLabel(message('config.name.label')).fill(name);
      await dialog(page).getByRole('button', { name: message('config.companies.createSubmit') }).click();
      await expect(toast(page, 'config.toast.companyCreated')).toBeVisible();
      await expect(suggestion).toHaveCount(0);
      await expect(companyRow(page, name).locator('[data-part="domain"]')).toHaveText([domain]);
    });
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

  // Split from the flow above so that neither test spends half of the 30 s budget of a test on its own: the company is linked through the API, as the dialog above does.
  test('the page of a company lists the tickets whose snapshot carries it, and a ticket links to the other tickets of its customer', async ({ page }) => {
    const world = await seedWorkspace();
    const company = `Gamma ${tag()}`;
    const { id: companyId } = await (await platformAdminClient()).companiesCreate({ name: company });
    const requester = `jane-${tag()}@customers.example.test`;
    const here = await world.openTicket({ body: 'No puedo iniciar sesión desde ayer', subject: 'Sin acceso', requester });
    const other = await world.openTicket({ body: 'Otra vez lo mismo', subject: 'Segundo ticket', requester });
    const stranger = await world.openTicket({ body: 'Una consulta de otra persona', subject: 'Otro cliente', requester: `ana-${tag()}@customers.example.test` });
    await world.asAgent.ticketsLinkCompany(here.id, { companyId, includeOtherOpenTickets: true });
    await world.asAgent.ticketsLinkCompany(here.id, { companyId: null }); // this ticket only: `other` keeps the company
    await signIn(page, world.agent);
    const detail = page.getByRole('region', { name: message('tickets.detail.label') });
    const open = async (number: string): Promise<void> => {
      await page.goto('/inbox');
      await page.getByRole('row').filter({ hasText: number }).getByRole('link', { name: number }).click();
      await expect(detail.locator('[data-part="number"]')).toHaveText(number);
    };

    await test.step('the page of the company lists the tickets whose snapshot carries it, and only those', async () => {
      await page.goto('/companies');
      await companyRow(page, company).getByRole('link', { name: company }).click();
      await expect(page.getByRole('heading', { name: company, level: 1 })).toBeVisible();
      await expect(page.getByRole('row').filter({ hasText: other.number })).toBeVisible();
      await expect(page.getByRole('row').filter({ hasText: here.number })).toHaveCount(0); // linked and unlinked: it no longer carries the company
      await expect(page.getByRole('row').filter({ hasText: stranger.number })).toHaveCount(0);
      await page.getByRole('row').filter({ hasText: other.number }).getByRole('link', { name: other.number }).click();
      await expect(detail.locator('[data-part="number"]')).toHaveText(other.number);
    });

    await test.step('the ticket links to the other tickets of its customer, as a filter on the line that its × takes off', async () => {
      await open(here.number);
      await detail.getByRole('link', { name: message('tickets.detail.customerHistory') }).click();
      const customer = page.locator('[data-filter="customer"]');
      await expect(customer.locator('[data-part="filter-said"]')).toHaveText(`${message('inbox.filters.customer')}: Jane Customer`);
      await expect(page).toHaveURL(/customer=/);
      await expect(page.getByRole('row').filter({ hasText: here.number })).toBeVisible();
      await expect(page.getByRole('row').filter({ hasText: other.number })).toBeVisible();
      await expect(page.getByRole('row').filter({ hasText: stranger.number })).toHaveCount(0);
      await expect(page.getByText(requester)).toHaveCount(0); // the address of the customer is shown nowhere
      await customer.locator('[data-part="filter-clear"]').click();
      await expect(page).not.toHaveURL(/customer=/);
      await expect(page.getByRole('row').filter({ hasText: stranger.number })).toBeVisible();
    });
  });

  // Product owner decision (2026-10-15): the history of a company spans every product of the viewer and never one they have no access to; the API scopes the list, each row names its product.
  test('the page of a company shows its tickets in every product of the viewer, and none of a product the viewer has no role in', async ({ page, browser }) => {
    const [alpha, beta] = [await seedWorkspace(), await seedWorkspace()];
    const admin = await platformAdminClient();
    const company = `Omega ${tag()}`;
    const domain = `omega-${tag()}.test`;
    const { id: companyId } = await admin.companiesCreate({ name: company });
    await admin.companiesAddDomain(companyId, { domain });
    const inAlpha = await alpha.openTicket({ body: 'Consulta en Alfa', subject: 'Ticket de Alfa', requester: `ana-${tag()}@${domain}` });
    const inBeta = await beta.openTicket({ body: 'Consulta en Beta', subject: 'Ticket de Beta', requester: `luis-${tag()}@${domain}` });
    // Beta's agent also works Alpha's help desk: a role and a team in both products.
    await admin.agentsGrantRole(beta.agent.id, alpha.productId, { role: 'AGENT' });
    await alpha.asAgent.teamsAddMember(alpha.teamId, { agentId: beta.agent.id });
    const history = (viewer: Page): Locator => viewer.getByRole('table', { name: message('companies.history.title') });

    await test.step('an agent of Alpha only sees the ticket of Alpha, with its product, and nothing of Beta', async () => {
      await signIn(page, alpha.agent);
      await page.goto(`/companies/${companyId}`);
      await expect(page.getByRole('heading', { name: company, level: 1 })).toBeVisible();
      await expect(history(page).getByRole('row').filter({ hasText: inAlpha.number })).toContainText(`Producto ${alpha.prefix}`);
      await expect(page.getByRole('row').filter({ hasText: inBeta.number })).toHaveCount(0);
      await expect(page.locator('body')).not.toContainText(`Producto ${beta.prefix}`);
    });

    await test.step('an agent of Alpha and Beta sees both, each with its product', async () => {
      const context = await browser.newContext();
      const both = await context.newPage();
      await signIn(both, beta.agent);
      await both.goto(`/companies/${companyId}`);
      await expect(history(both).getByRole('row').filter({ hasText: inAlpha.number })).toContainText(`Producto ${alpha.prefix}`);
      await expect(history(both).getByRole('row').filter({ hasText: inBeta.number })).toContainText(`Producto ${beta.prefix}`);
      await context.close();
    });
  });

  // R3: the organization admin without a role in a product reads the registry (ADR-0038) and no ticket of any product (ADR-0057 §2): the page says so, and no ticket of the company shows.
  test('an organization admin without a role in any product reads the company and is told there is no product to see its tickets in', async ({ page }) => {
    const world = await seedWorkspace();
    const admin = await platformAdminClient();
    const company = (await admin.companiesRead(world.company)).name;
    const ticket = await world.openTicket({ body: 'Consulta de la empresa', subject: 'Ticket de la empresa' }); // an address of the company's domain
    const subject = `e2e-org-admin-${tag()}`;
    const person = { subject, email: `${subject}@example.test` };
    const { id } = await admin.agentsRegister({ displayName: 'Olga Organización', email: person.email });
    await admin.agentsLinkIdentity(id, { provider: agent.provider, subject });
    await admin.agentsMarkPlatformAdmin(id);
    const historyReads: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/tickets') historyReads.push(request.url());
    });
    await signIn(page, person);
    await page.goto(`/companies/${world.company}`);
    await expect(page.getByRole('heading', { name: company, level: 1 })).toBeVisible();
    await expect(page.locator('[data-part="no-membership"]')).toContainText(message('companies.history.noMembership.title'));
    await expect(page.getByRole('row').filter({ hasText: ticket.number })).toHaveCount(0);
    await expect(page.getByRole('table', { name: message('companies.history.title') })).toHaveCount(0);
    expect(historyReads.filter((url) => url.includes('companyId='))).toEqual([]);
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

  test('the page of a company opens on «Tickets», keeps the tab in the address, and lists its contacts and its policies in their own tabs', async ({ page }) => {
    const world = await seedWorkspace({ companyName: `Acme ${tag()}` });
    const ticket = await world.openTicket({ body: 'Consulta de la empresa', subject: 'Ticket de la empresa', requester: `jane-${tag()}@customers.example.test` });
    await world.asAgent.ticketsLinkCompany(ticket.id, { companyId: world.company });
    await signIn(page, world.agent);
    const tab = (name: string): Locator => page.getByRole('tab', { name: message(`companies.tabs.${name}`) });
    await page.goto(`/companies/${world.company}`);
    await expect(tab('tickets')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel').getByRole('row').filter({ hasText: ticket.number })).toBeVisible();
    await expect(tab('settings')).toHaveCount(0); // the registry is the platform admin's

    // The directory learns the company of the contact through the outbox, a moment after the link: wait for the API, not a fixed time.
    await expect.poll(async () => (await world.asAgent.contactDirectoryList({ companyId: world.company, limit: 100 })).items.map((contact) => contact.displayName), { timeout: 20_000 }).toContain('Jane Customer');
    await tab('tickets').press('ArrowRight');
    await expect(tab('contacts')).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/\?tab=contacts$/);
    const contacts = page.getByRole('table', { name: message('companies.contacts.title') });
    await expect(contacts.getByRole('link', { name: 'Jane Customer' })).toHaveAttribute('href', /\/contacts\//);

    await tab('contacts').press('ArrowRight');
    await expect(tab('policies')).toHaveAttribute('aria-selected', 'true');
    await expect(tab('policies')).toBeFocused();
    await expect(page).toHaveURL(/\?tab=policies$/);
    await expect(page.locator('[data-part="company-sla-policies"]')).toBeVisible();
    await expect(page.getByRole('tabpanel').getByRole('row')).toHaveCount(0);

    await page.reload();
    await expect(tab('policies')).toHaveAttribute('aria-selected', 'true');
    await page.goto(`/companies/${world.company}?tab=nonsense`);
    await expect(tab('tickets')).toHaveAttribute('aria-selected', 'true');
  });

  test('the page of a company reflows at 320 px: no horizontal scroll, the tickets and the way back in reach', async ({ page }) => {
    const world = await seedWorkspace({ companyName: `Acme ${tag()}` });
    const ticket = await world.openTicket({ body: 'Consulta de la empresa', subject: 'Una consulta con un asunto bastante largo para comprobar que el texto se reparte en varias líneas', requester: `jane-${tag()}@customers.example.test` });
    const company = (await (await platformAdminClient()).companiesRead(world.company)).name;
    await world.asAgent.ticketsLinkCompany(ticket.id, { companyId: world.company });
    await page.setViewportSize({ width: 320, height: 700 });
    await signIn(page, world.agent);
    await page.goto(`/companies/${world.company}`);
    await expect(page.getByRole('heading', { name: company, level: 1 })).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: ticket.number })).toBeVisible();
    await expect(page.locator('[data-part="back"]')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
});
