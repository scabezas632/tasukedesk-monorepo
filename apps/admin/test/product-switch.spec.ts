import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';

const detail = (page: Page): Locator => page.getByRole('region', { name: message('tickets.detail.label') });
const assignee = (page: Page): Locator => detail(page).getByLabel(message('tickets.actions.assignee'), { exact: true });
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
  await expect(productInUse(page)).toHaveText(world.prefix);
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
    await expect(productInUse(page)).toHaveText(first.prefix);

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
    await expect(productInUse(page)).toHaveText(first.prefix);

    await page.goto(`/inbox/${other.id}`);

    await expect(detail(page).locator('[data-part="number"]')).toHaveText(other.number);
    await expect(productInUse(page)).toHaveText(second.prefix);
    await expect(assignee(page).locator('option', { hasText: colleague })).toHaveCount(1);
  });
});
