import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';
import { specialistOf } from './support/specialist';

const detail = (page: Page): Locator => page.getByRole('region', { name: message('tickets.detail.label') });
const assignee = (page: Page): Locator => detail(page).getByLabel(message('tickets.actions.assignee'), { exact: true });
const escalationHeading = (page: Page, team: string): Locator => page.getByRole('heading', { name: message('escalations.card.label', { team }) });
const productInUse = (page: Page): Locator => page.locator('[data-part="switcher-name"]');

/** Two products the same agent works in, each with one ticket and a colleague of its own: Grace (the world's agent) is in both, `colleague` only in the second. */
async function twoProducts(): Promise<{ first: Workspace; second: Workspace; colleague: string }> {
  const [first, second] = await Promise.all([seedWorkspace(), seedWorkspace()]);
  const admin = await platformAdminClient();
  await admin.agentsGrantRole(first.agent.id, second.productId, { role: 'AGENT' });
  const colleague = `Barbara ${second.prefix}`;
  const { id } = await admin.agentsRegister({ displayName: colleague, email: `e2e-switch-${second.prefix.toLowerCase()}@example.test` });
  await admin.agentsGrantRole(id, second.productId, { role: 'AGENT' });
  return { first, second, colleague };
}

async function chooseProduct(page: Page, world: Workspace): Promise<void> {
  await page.locator('[data-part="trigger"]').click();
  await page.getByRole('searchbox', { name: message('shell.switcher.search') }).fill(`Producto ${world.prefix}`);
  await page.getByRole('listbox', { name: message('shell.switcher.products') }).getByRole('option').first().click();
  await expect(productInUse(page)).toHaveText(`Producto ${world.prefix}`);
}

/** An escalation of a new ticket of `world` to its team «Tecnología», which `worker` works too, so its queue is in their rail. */
async function escalationIn(world: Workspace, worker: string): Promise<{ id: string; teamName: string }> {
  const { teamId, teamName } = await specialistOf(world);
  await world.asAgent.teamsAddMember(teamId, { agentId: worker });
  const ticket = await world.openTicket({ body: 'No puedo exportar las obras', subject: `Exportar ${world.prefix}` });
  const { escalationId } = await world.asAgent.ticketEscalationsEscalate(ticket.id, { teamId, reason: 'Falla', summary: 'Sale vacío' });
  return { id: escalationId, teamName };
}

/** The people, topics and statuses on offer are those of the product in use, so the ticket on screen is always one of that product. */
test.describe('the product in use and the ticket on screen', () => {
  test('choosing another product closes the open ticket and shows the queue of that product @critical', async ({ page }) => {
    test.setTimeout(120_000);
    const { first, second } = await twoProducts();
    const ticket = await first.openTicket({ body: 'No puedo entrar', subject: 'Acceso' });
    const other = await second.openTicket({ body: 'No veo mis pagos', subject: 'Pagos' });
    await signIn(page, first.agent);
    await page.goto(`/inbox/${ticket.id}?product=${first.productId}&topic=${first.topics.access}`);
    await expect(detail(page).locator('[data-part="number"]')).toHaveText(ticket.number);
    await expect(productInUse(page)).toHaveText(`Producto ${first.prefix}`);

    await chooseProduct(page, second);

    await expect(page).toHaveURL(/\/inbox$/);
    await expect(detail(page)).toHaveCount(0);
    await expect(page.locator(`[data-ticket-id="${other.id}"]`)).toBeVisible();
    await expect(page.locator(`[data-ticket-id="${ticket.id}"]`)).toHaveCount(0);
  });

  test('opening a ticket of another product by its address changes the product in use, so its own people are on offer', async ({ page }) => {
    test.setTimeout(120_000);
    const { first, second, colleague } = await twoProducts();
    const other = await second.openTicket({ body: 'No veo mis pagos', subject: 'Pagos' });
    await signIn(page, first.agent);
    await page.goto(`/inbox?product=${first.productId}`);
    await expect(productInUse(page)).toHaveText(`Producto ${first.prefix}`);

    await page.goto(`/inbox/${other.id}`);

    await expect(detail(page).locator('[data-part="number"]')).toHaveText(other.number);
    await expect(productInUse(page)).toHaveText(`Producto ${second.prefix}`);
    await expect(assignee(page).locator('option', { hasText: colleague })).toHaveCount(1);
  });

  test('choosing another product from the list leaves the filters of the product behind and keeps the others', async ({ page }) => {
    test.setTimeout(120_000);
    const { first, second } = await twoProducts();
    const other = await second.openTicket({ body: 'No veo mis pagos', subject: 'Pagos' });
    await signIn(page, first.agent);
    await page.goto(`/inbox?product=${first.productId}&topic=${first.topics.access}&priority=NORMAL`);
    await expect(productInUse(page)).toHaveText(`Producto ${first.prefix}`);

    await chooseProduct(page, second);

    await expect(page).toHaveURL(/\/inbox\?priority=NORMAL$/);
    await expect(page.locator(`[data-ticket-id="${other.id}"]`)).toBeVisible();
  });

  test('choosing another product closes the open escalation and shows the queue of that product', async ({ page }) => {
    test.setTimeout(120_000);
    const { first, second } = await twoProducts();
    const [open, other] = await Promise.all([escalationIn(first, first.agent.id), escalationIn(second, first.agent.id)]);
    await signIn(page, first.agent);
    await page.goto(`/escalations/${open.id}?product=${first.productId}`);
    await expect(escalationHeading(page, open.teamName)).toBeVisible();
    await expect(productInUse(page)).toHaveText(`Producto ${first.prefix}`);

    await chooseProduct(page, second);

    await expect(page).toHaveURL(/\/escalations$/);
    await expect(page.locator(`[data-escalation-id="${other.id}"]`)).toBeVisible();
    await expect(page.locator(`[data-escalation-id="${open.id}"]`)).toHaveCount(0);
  });

  test('opening an escalation of another product by its address changes the product in use, so its team is named', async ({ page }) => {
    test.setTimeout(120_000);
    const { first, second } = await twoProducts();
    const other = await escalationIn(second, first.agent.id);
    await signIn(page, first.agent);
    await page.goto(`/inbox?product=${first.productId}`);
    await expect(productInUse(page)).toHaveText(`Producto ${first.prefix}`);

    await page.goto(`/escalations/${other.id}`);

    await expect(productInUse(page)).toHaveText(`Producto ${second.prefix}`);
    await expect(escalationHeading(page, other.teamName)).toBeVisible();
  });

  test('each tab keeps its own product: choosing another one in a second tab leaves the ticket of the first as it was', async ({ page, context }) => {
    test.setTimeout(120_000);
    const { first, second, colleague } = await twoProducts();
    const ticket = await first.openTicket({ body: 'No puedo entrar', subject: 'Acceso' });
    await signIn(page, first.agent);
    await page.goto(`/inbox/${ticket.id}?product=${first.productId}`);
    await expect(productInUse(page)).toHaveText(`Producto ${first.prefix}`);

    const tab = await context.newPage();
    await tab.goto('/inbox');
    await expect(productInUse(tab), 'a new tab opens in the product chosen last').toHaveText(`Producto ${first.prefix}`);
    await chooseProduct(tab, second);

    // Used again after the choice made in the other tab, so a change that came from it would already show.
    await page.bringToFront();
    await page.locator('[data-part="trigger"]').click();
    await expect(page.getByRole('searchbox', { name: message('shell.switcher.search') })).toBeVisible();
    await expect(productInUse(page)).toHaveText(`Producto ${first.prefix}`);
    await expect(detail(page).locator('[data-part="number"]')).toHaveText(ticket.number);
    await expect(assignee(page).locator('option', { hasText: colleague })).toHaveCount(0);
  });
});
