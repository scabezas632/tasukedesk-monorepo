import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { agent } from './support/ports';
import { agentClient, seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';

/** A second agent of the world's help desk, who receives the notices: Grace (the world's agent, a PRODUCT_ADMIN) puts tickets on them. */
async function colleagueOf(world: Workspace): Promise<{ id: string; subject: string; email: string }> {
  const admin = await platformAdminClient();
  const subject = `e2e-bell-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const person = { subject, email: `${subject}@example.test` };
  const { id } = await admin.agentsRegister({ displayName: 'Barbara Liskov', email: person.email });
  await admin.agentsLinkIdentity(id, { provider: agent.provider, subject });
  await admin.agentsGrantRole(id, world.productId, { role: 'AGENT' });
  await world.asAgent.teamsAddMember(world.teamId, { agentId: id });
  return { id, ...person };
}

const bell = (page: Page) => page.locator('[data-part="bell"]');
const badge = (page: Page) => page.locator('[data-part="bell-badge"]');

/** Waits until the API's dispatcher turned the assignments into notices: it delivers in the background, a moment after the request. */
async function noticesArrived(person: { subject: string; email: string }, count: number): Promise<void> {
  const client = await agentClient(person.subject, person.email);
  await expect.poll(async () => (await client.myNotificationsUnreadCount()).unreadCount, { timeout: 15_000 }).toBe(count);
}

test.describe('the notification bell', () => {
  test('tells an agent a ticket was assigned to them, opens it from the bell and marks it read @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const barbara = await colleagueOf(world);
    const ticket = await world.openTicket({ body: 'No puedo exportar las obras', subject: 'Exportar obras' });
    await world.asAgent.ticketsAssign(ticket.id, { agentId: barbara.id });
    await noticesArrived(barbara, 1);

    await signIn(page, barbara);
    await expect(badge(page)).toHaveText('1');
    await expect(bell(page)).toHaveAttribute('aria-label', message('shell.notifications.label', { count: '1' }));

    await test.step('with something unread, Tasu\'s round avatar sits in the middle of the button, beside the count', async () => {
      const button = await bell(page).boundingBox();
      const icon = await bell(page).locator('[data-part="tasu"]').boundingBox();
      expect(button).not.toBeNull();
      expect(icon).not.toBeNull();
      expect(Math.abs(icon!.x + icon!.width / 2 - (button!.x + button!.width / 2)), 'horizontally').toBeLessThanOrEqual(1);
      expect(Math.abs(icon!.y + icon!.height / 2 - (button!.y + button!.height / 2)), 'vertically').toBeLessThanOrEqual(1);
    });

    await test.step('the list names the ticket and the product, and the notice is unread', async () => {
      await bell(page).click();
      const notice = page.locator('[data-part="notification"]').filter({ hasText: ticket.number });
      await expect(notice.locator('[data-part="notification-text"]')).toHaveText(message('shell.notifications.kind.TICKET_ASSIGNED', { number: ticket.number }));
      await expect(notice).toContainText(`Producto ${world.prefix}`);
      await expect(notice).toHaveAttribute('data-unread', 'true');
      // golden rule 7: nothing of the customer or of the conversation in the bell
      await expect(page.locator('[data-part="menu-panel"]')).not.toContainText('Jane Customer');
      await expect(page.locator('[data-part="menu-panel"]')).not.toContainText('No puedo exportar');
    });

    await test.step('opening the notice opens its ticket and the bell has nothing unread', async () => {
      await page.locator('[data-part="notification"]').filter({ hasText: ticket.number }).click();
      await expect(page).toHaveURL(new RegExp(`/inbox/${ticket.id}$`));
      await expect(page.getByRole('region', { name: message('tickets.detail.label') }).locator('[data-part="number"]')).toHaveText(ticket.number);
      await expect(badge(page)).toHaveCount(0);
      await expect(bell(page)).toHaveAttribute('aria-label', message('shell.notifications.labelNone'));
    });
  });

  test('updates while the panel is open and marks every notice read at once, from the keyboard', async ({ page }) => {
    const world = await seedWorkspace();
    const barbara = await colleagueOf(world);
    await page.clock.install();
    await signIn(page, barbara);
    await expect(bell(page)).toHaveAttribute('aria-label', message('shell.notifications.labelNone'));

    const first = await world.openTicket({ body: 'Primer ticket para Barbara' });
    const second = await world.openTicket({ body: 'Segundo ticket para Barbara' });
    await world.asAgent.ticketsAssign(first.id, { agentId: barbara.id });
    await world.asAgent.ticketsAssign(second.id, { agentId: barbara.id });
    await noticesArrived(barbara, 2);
    // The bell polls every 30 seconds while the tab is visible; the dispatcher of the API may need a moment, so time moves until the count shows.
    await expect(async () => {
      await page.clock.fastForward(31_000);
      await expect(badge(page)).toHaveText('2', { timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
    await expect(page.locator('[data-part="bell-live"]')).toHaveText(message('shell.notifications.announcement', { count: 2 }, 2));

    await bell(page).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-part="notification"]')).toHaveCount(2);
    await page.locator('[data-part="mark-all"]').click();
    await expect(page.locator('[data-part="notification"][data-unread="true"]')).toHaveCount(0);
    await expect(badge(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-part="menu-panel"]')).toHaveCount(0);
    await expect(bell(page)).toBeFocused();
  });

  test('sits in the top bar on a phone, and its list stays inside the screen', async ({ page }) => {
    const world = await seedWorkspace();
    const barbara = await colleagueOf(world);
    const ticket = await world.openTicket({ body: 'Un ticket para el teléfono' });
    await world.asAgent.ticketsAssign(ticket.id, { agentId: barbara.id });
    await noticesArrived(barbara, 1);
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, barbara);
    const topBell = page.locator('header [data-part="bell"]');
    await expect(topBell).toBeVisible();
    await topBell.click();
    await expect(page.locator('[data-part="notification"]')).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the page does not scroll sideways').toBe(true);
  });
});
