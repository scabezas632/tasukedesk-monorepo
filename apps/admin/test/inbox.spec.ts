import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';

const row = (page: Page, number: string) => page.getByRole('row').filter({ hasText: number });

async function worldWithThreeTickets(): Promise<{ world: Workspace; urgent: { id: string; number: string }; normal: { id: string; number: string }; low: { id: string; number: string } }> {
  const world = await seedWorkspace();
  const low = await world.openTicket({ body: 'Quisiera cambiar el logo de mi cuenta cuando pueda', priority: 'LOW', topicId: world.topics.billing });
  const normal = await world.openTicket({ body: 'No me llega el correo de confirmación desde ayer', topicId: world.topics.access });
  const urgent = await world.openTicket({ body: 'No podemos facturar: el panel responde error 500', subject: 'Facturación caída', priority: 'URGENT', topicId: world.topics.billing });
  return { world, urgent, normal, low };
}

test.describe('the inbox', () => {
  test('shows each ticket with its triage band, its subject or the start of its first message, and names instead of ids @critical', async ({ page }) => {
    const { world, urgent, normal, low } = await worldWithThreeTickets();
    await signIn(page, world.agent);

    await test.step('the band leads each row with the priority code', async () => {
      await expect(row(page, urgent.number).locator('[data-part="code"]')).toHaveText(message('tickets.band.code.URGENT'));
      await expect(row(page, normal.number).locator('[data-part="code"]')).toHaveText(message('tickets.band.code.NORMAL'));
      await expect(row(page, low.number).locator('[data-part="code"]')).toHaveText(message('tickets.band.code.LOW'));
    });

    await test.step('a ticket with a subject shows it, one without shows the start of its first message', async () => {
      await expect(row(page, urgent.number).locator('[data-part="subject"]')).toHaveText('Facturación caída');
      await expect(row(page, normal.number).locator('[data-part="subject"]')).toHaveCount(0);
      await expect(row(page, normal.number).locator('[data-part="excerpt"]')).toContainText('No me llega el correo');
    });

    await test.step('the topic, the contact and the status are names', async () => {
      await expect(row(page, urgent.number).locator('[data-part="topic"]')).toHaveText('Facturación');
      await expect(row(page, urgent.number).locator('[data-part="contact"]')).toContainText('Jane Customer');
      await expect(row(page, urgent.number).locator('[data-part="assignee"]')).toHaveText(message('inbox.row.unassigned'));
      await expect(row(page, urgent.number).locator('[data-part="status"]')).toHaveText('Nuevo');
    });
  });

  test('narrows the list with filters that live in the address, and finds a ticket by its exact number', async ({ page }) => {
    const { world, urgent, normal, low } = await worldWithThreeTickets();
    await signIn(page, world.agent);
    await expect(row(page, low.number)).toBeVisible();

    await test.step('a priority filter leaves only that priority and is written in the address', async () => {
      await page.getByLabel(message('inbox.filters.priority'), { exact: true }).selectOption('URGENT');
      await expect(row(page, urgent.number)).toBeVisible();
      await expect(row(page, normal.number)).toHaveCount(0);
      await expect(page).toHaveURL(/priority=URGENT/);
    });

    await test.step('the address alone brings the same list back', async () => {
      await page.reload();
      await expect(row(page, urgent.number)).toBeVisible();
      await expect(row(page, low.number)).toHaveCount(0);
    });

    await test.step('with nothing left to show it says so and offers to clear the filters', async () => {
      await page.getByLabel(message('inbox.filters.topic'), { exact: true }).selectOption({ label: 'Acceso' });
      await expect(page.getByText(message('inbox.noResults.title'))).toBeVisible();
      await page.locator('.state').getByRole('button', { name: message('inbox.filters.clear') }).click();
      await expect(row(page, low.number)).toBeVisible();
    });

    await test.step('an exact number finds one ticket however it is typed', async () => {
      await page.getByLabel(message('inbox.filters.number')).fill(normal.number.toLowerCase().replace('-', ' '));
      await page.getByRole('button', { name: message('inbox.filters.search') }).click();
      await expect(row(page, normal.number)).toBeVisible();
      await expect(row(page, urgent.number)).toHaveCount(0);
    });
  });

  test('puts the most urgent first when sorted by priority', async ({ page }) => {
    const { world, urgent, low } = await worldWithThreeTickets();
    await signIn(page, world.agent);
    await page.getByLabel(message('inbox.filters.sort'), { exact: true }).selectOption('priority');
    await expect(page).toHaveURL(/sort=priority/);
    const rows = page.locator('tbody [data-ticket-id]');
    await expect(rows.first().locator('[data-part="number"]')).toHaveText(urgent.number);
    await expect(rows.last().locator('[data-part="number"]')).toHaveText(low.number);
  });

  test('moves through the tickets with j and k, and stops at the ends', async ({ page }) => {
    const { world } = await worldWithThreeTickets();
    await signIn(page, world.agent);
    const rows = page.locator('tbody [data-ticket-id]');
    await expect(rows).toHaveCount(3);

    await page.keyboard.press('j');
    await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('j');
    await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'false');
    await page.keyboard.press('k');
    await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('k');
    await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'true');
  });

  test('says there is nothing to attend when the product has no tickets', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await expect(page.getByText(message('inbox.empty.inbox.title'))).toBeVisible();
  });

  test('keeps the discarded tickets in their own view, with the stamp @critical', async ({ page }) => {
    const { world, urgent } = await worldWithThreeTickets();
    await world.asAgent.ticketsDiscard(urgent.id, { reason: 'SPAM' });
    await signIn(page, world.agent);
    await expect(row(page, urgent.number)).toHaveCount(0);
    await page.getByRole('link', { name: message('shell.queue.discarded') }).click();
    await expect(row(page, urgent.number)).toBeVisible();
    await expect(row(page, urgent.number).locator('[data-part="stamp"]')).toHaveText(message('tickets.discard.stamp'));
    await expect(row(page, urgent.number).locator('[data-part="deadline"]')).toContainText('Se puede restaurar hasta el');
  });

  test('refreshes by itself every 30 seconds while the tab is visible, keeping the selection', async ({ page }) => {
    const { world } = await worldWithThreeTickets();
    await page.clock.install();
    await signIn(page, world.agent);
    const rows = page.locator('tbody [data-ticket-id]');
    await expect(rows).toHaveCount(3);
    await page.keyboard.press('j');
    await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'true');
    const selectedId = await rows.nth(0).getAttribute('data-ticket-id');
    expect(selectedId).not.toBeNull();

    const fresh = await world.openTicket({ body: 'Un ticket que llega mientras se mira la bandeja' });
    await page.clock.fastForward(31_000);
    await expect(row(page, fresh.number)).toBeVisible();
    // The new ticket arrives on top (newest first): the selection stays on the ticket that was selected, which is now the second row, not on the first row.
    await expect(page.locator('tbody [data-ticket-id][aria-selected="true"]')).toHaveCount(1);
    await expect(page.locator(`tbody [data-ticket-id="${selectedId ?? ''}"]`)).toHaveAttribute('aria-selected', 'true');
    await expect(row(page, fresh.number)).toHaveAttribute('aria-selected', 'false');
  });
});
