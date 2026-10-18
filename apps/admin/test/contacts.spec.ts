import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';
import { specialistOf } from './support/specialist';

const tag = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const row = (page: Page, text: string): Locator => page.getByRole('row').filter({ hasText: text });
const search = (page: Page): Locator => page.getByLabel(message('contacts.search'));

/**
 * The directory learns which products know a contact when the event of the ticket is processed (docs/04: `knownInProductIds`, through the outbox), a moment after the ticket opens. The test
 * waits for the API to list them, polling with a bound, before the browser looks; no fixed sleep.
 */
async function untilListed(world: Workspace, names: readonly string[]): Promise<void> {
  await expect
    .poll(async () => {
      const listed = (await world.asAgent.contactDirectoryList({ productId: world.productId, limit: 100 })).items.map((contact) => contact.displayName);
      return names.every((name) => listed.includes(name));
    }, { timeout: 20_000 })
    .toBe(true);
}

/** Every address the browser asks for, so a test can prove that the text of a search never travels in one (ADR-0057: no personal data in a URL). */
function requestedUrls(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (request) => urls.push(request.url()));
  return urls;
}
const carries = (urls: readonly string[], text: string): string[] => urls.filter((url) => [text, encodeURIComponent(text)].some((form) => decodeURIComponent(url).toLowerCase().includes(form.toLowerCase()) || url.toLowerCase().includes(form.toLowerCase())));

/** Types a search and waits for the answer of the BFF route that carries it (a POST), so the assertions read the result of THIS text. */
async function searchFor(page: Page, text: string): Promise<void> {
  const answered = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/contacts/search' && (response.request().postData() ?? '').includes(JSON.stringify(text).slice(1, -1)));
  await search(page).fill(text);
  expect((await answered).ok()).toBe(true);
}

test.describe('the contacts directory', () => {
  test('a help desk agent finds a contact by name and by e-mail, sees the e-mail, opens their page with their tickets, and goes from a ticket to its contact and company @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const registered = await (await platformAdminClient()).companiesRead(world.company);
    const name = `Valentina Ríos ${tag()}`;
    const email = `vrios-${tag()}@${registered.domains[0] ?? ''}`; // an address of the company's domain: the contact joins it
    const ticket = await world.openTicket({ body: 'No puedo exportar', subject: 'Exportar obras', requester: email, requesterName: name });
    await world.openTicket({ body: 'Otra consulta', subject: 'Otra persona', requester: `ana-${tag()}@customers.example.test`, requesterName: 'Ana Otra' });
    await untilListed(world, [name, 'Ana Otra']);
    const urls = requestedUrls(page);
    await signIn(page, world.agent);

    await test.step('the directory has its entry in the rail', async () => {
      await page.locator('[data-part="directory-section"]').getByRole('link', { name: message('shell.directory.contacts') }).click();
      await expect(page.getByRole('heading', { name: message('contacts.title'), level: 1 })).toBeVisible();
      await expect(row(page, name)).toBeVisible();
      await expect(row(page, 'Ana Otra')).toBeVisible();
    });

    await test.step('finds the contact by name, with the e-mail under it', async () => {
      await searchFor(page, 'valentina');
      await expect(row(page, name).locator('[data-part="email"]')).toHaveText(email);
      await expect(row(page, 'Ana Otra')).toHaveCount(0);
    });

    await test.step('finds the contact by e-mail', async () => {
      await searchFor(page, email);
      await expect(row(page, name)).toBeVisible();
      await expect(row(page, 'Ana Otra')).toHaveCount(0);
    });

    await test.step('opens the page of the contact: the e-mail and the history with the ticket, which opens', async () => {
      await row(page, name).getByRole('link', { name }).click();
      await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
      await expect(page.locator('[data-part="details"] [data-part="email"]')).toHaveText(email);
      const history = page.getByRole('table', { name: message('contacts.history.title') });
      await expect(history.getByRole('row').filter({ hasText: ticket.number })).toContainText('Exportar obras');
      await expect(page.getByRole('tablist')).toHaveCount(0); // the page of a contact is its header and its tickets
      await row(page, ticket.number).getByRole('link', { name: ticket.number }).click();
      await expect(page.getByRole('region', { name: message('tickets.detail.label') }).locator('[data-part="number"]')).toHaveText(ticket.number);
      await expect(page).toHaveURL(/\/inbox\/[^?]+\?customer=/); // the other tickets of the contact beside it
      await page.goBack();
      await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
    });

    const detail = page.getByRole('region', { name: message('tickets.detail.label') });
    await test.step('from the ticket, the name of the customer opens the page of the contact, whose history has the ticket', async () => {
      await detail.getByRole('link', { name: message('tickets.detail.openContactOf', { name }) }).click();
      await expect(page).toHaveURL(/\/contacts\/[0-9a-f-]+$/);
      await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
      await expect(row(page, ticket.number)).toBeVisible();
    });

    await test.step('from the ticket, the company of the customer opens the page of the company, whose history has the ticket', async () => {
      await row(page, ticket.number).getByRole('link', { name: ticket.number }).click();
      await expect(detail.locator('[data-part="number"]')).toHaveText(ticket.number);
      await detail.getByRole('link', { name: message('tickets.detail.openCompanyOf', { name: registered.name }) }).click();
      await expect(page).toHaveURL(new RegExp(`/companies/${world.company}$`));
      await expect(page.getByRole('heading', { name: registered.name, level: 1 })).toBeVisible();
      await expect(row(page, ticket.number)).toBeVisible();
    });

    expect(carries(urls, 'valentina'), 'the text of a search travelled in an address').toEqual([]);
    expect(carries(urls, email), 'the e-mail travelled in an address').toEqual([]);
  });

  // ADR-0057 §3 and §4: a member of the product outside its help desk sees the name, the company and the tickets they may read, never the e-mail (it is not in the answer), and a text
  // shaped like an address is compared with nobody's, so the search never confirms that an address is a customer. ADR-0063 §1: a specialist has a role in the product, so the tickets
  // they may read are every ticket of the product, the one escalated to their team and the others alike; they still read them without the customer's e-mail.
  test('a specialist sees the name, the company and every ticket of the product, never an e-mail, and an e-mail search finds nobody @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const tomas = await specialistOf(world);
    const registered = await (await platformAdminClient()).companiesRead(world.company);
    const company = registered.name;
    const name = `Valentina Ríos ${tag()}`;
    const email = `vrios-${tag()}@${registered.domains[0] ?? ''}`; // an address of the company's domain: the contact joins it
    const escalated = await world.openTicket({ body: 'Falla la exportación', subject: 'Exportar obras', requester: email, requesterName: name });
    const other = await world.openTicket({ body: 'Otra consulta suya', subject: 'Sin derivar', requester: email, requesterName: name });
    await world.asAgent.ticketEscalationsEscalate(escalated.id, { teamId: tomas.teamId, reason: 'Exportación', summary: 'No exporta desde ayer' });
    await untilListed(world, [name]);
    const urls = requestedUrls(page);
    await signIn(page, tomas);

    await test.step('finds the contact by name, with the company and without an e-mail', async () => {
      await page.locator('[data-part="directory-section"]').getByRole('link', { name: message('shell.directory.contacts') }).click();
      await searchFor(page, 'valentina');
      await expect(row(page, name)).toContainText(company);
      await expect(page.locator('[data-part="email"]')).toHaveCount(0);
      await expect(page.locator('body')).not.toContainText(email);
    });

    await test.step('a search by the e-mail finds nobody, and says so', async () => {
      await searchFor(page, email);
      await expect(page.getByText(message('contacts.noMatch.title'))).toBeVisible();
      await expect(row(page, name)).toHaveCount(0);
    });

    await test.step('the page of the contact has the name, the company and both of their tickets (ADR-0063 §1), and no e-mail anywhere', async () => {
      await searchFor(page, 'valentina');
      await row(page, name).getByRole('link', { name }).click();
      await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
      await expect(page.locator('[data-part="details"] [data-part="company"]')).toHaveText(company);
      await expect(page.locator('[data-part="details"]')).not.toContainText(message('contacts.detail.email'));
      await expect(row(page, escalated.number)).toContainText('Exportar obras');
      await expect(row(page, other.number)).toContainText('Sin derivar'); // not escalated to his team, and read all the same as an agent of the product
      await expect(page.locator('body')).not.toContainText(email);
      expect(await page.content()).not.toContain(email);
    });

    expect(carries(urls, 'valentina'), 'the text of a search travelled in an address').toEqual([]);
    expect(carries(urls, email), 'the e-mail travelled in an address').toEqual([]);
  });

  test('the directory and the page of a contact reflow at 320 px: no horizontal scroll, the search and the way back in reach', async ({ page }) => {
    const world = await seedWorkspace({ companyName: `Acme Construcciones y Servicios Integrales ${tag()}` });
    const name = `Maximiliano Bartolomé de las Casas Fernández ${tag()}`;
    const ticket = await world.openTicket({ body: 'Consulta', subject: 'Una consulta con un asunto bastante largo para comprobar que el texto se reparte en varias líneas', requesterName: name });
    await untilListed(world, [name]);
    await page.setViewportSize({ width: 320, height: 700 });
    await signIn(page, world.agent);
    const fits = (): Promise<boolean> => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

    await page.goto('/contacts');
    await expect(search(page)).toBeVisible();
    await expect(row(page, name)).toBeVisible();
    expect(await fits()).toBe(true);

    await row(page, name).getByRole('link', { name }).click();
    await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
    await expect(row(page, ticket.number)).toBeVisible();
    await expect(page.locator('[data-part="back"]')).toBeVisible();
    expect(await fits()).toBe(true);
  });
});
