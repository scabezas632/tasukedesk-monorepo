import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';
import { specialistOf } from './support/specialist';
import type { Specialist } from './support/specialist';

const ALL_DAY = [{ start: '00:00', end: '24:00' }];
const inboxRow = (page: Page, number: string): Locator => page.getByRole('row').filter({ hasText: number });
const ticketPolicy = (page: Page): Locator => page.locator('.head__line [data-part="sla-applied-policy"]');
const card = (page: Page, specialist: Specialist): Locator => page.getByRole('article', { name: message('escalations.card.label', { team: specialist.teamName }) });

interface Premium {
  readonly world: Workspace;
  readonly tomas: Specialist;
  readonly policyId: string;
  readonly ticket: { readonly id: string; readonly number: string; readonly escalationId: string; readonly dueAt: string };
}

/**
 * A product whose clock never closes (so the targets read the same whatever the day or the hour), with a policy «Premium» given to the company of the customer, and a
 * ticket of that customer, opened after, escalated to a specialist team: the clocks of both keep the targets of «Premium» (ADR-0060 §8).
 */
async function premiumTicket(): Promise<Premium> {
  const world = await seedWorkspace();
  const tomas = await specialistOf(world);
  const sla = await world.asAgent.productsSla(world.productId);
  await world.asAgent.productsConfigureSla(world.productId, {
    ...sla,
    enabled: true,
    calendar: { ...sla.calendar, weeklySchedule: { MONDAY: ALL_DAY, TUESDAY: ALL_DAY, WEDNESDAY: ALL_DAY, THURSDAY: ALL_DAY, FRIDAY: ALL_DAY, SATURDAY: ALL_DAY, SUNDAY: ALL_DAY }, holidays: [] },
  });
  const current = await world.asAgent.productsSla(world.productId);
  const { id: policyId } = await world.asAgent.slaPoliciesCreate(world.productId, { name: 'Premium', customerTargets: current.customerTargets, defaultLevelTargets: current.defaultLevelTargets, levelTargets: [] });
  await world.asAgent.slaPoliciesAssign(world.productId, world.company, { policyId });

  const opened = await world.openTicket({ body: 'No podemos entrar al panel desde la mañana', subject: 'Sin acceso al panel' });
  await world.asAgent.ticketsAssign(opened.id, { agentId: world.agent.id });
  const { escalationId } = await world.asAgent.ticketEscalationsEscalate(opened.id, { teamId: tomas.teamId, reason: 'Falla el acceso', summary: 'Nadie de la empresa puede entrar' });
  const listed = (await world.asAgent.ticketsList({ productId: world.productId })).items.find((item) => item.id === opened.id);
  const dueAt = listed?.sla?.firstResponse?.dueAt;
  if (dueAt == null) throw new Error('the ticket of «Premium» has no due moment');
  return { world, tomas, policyId, ticket: { ...opened, escalationId, dueAt } };
}

/**
 * The SLA policy in the details (ADR-0060 §8.6, §8.8), on the real API: the header of the ticket and the card of its escalation name the policy whose targets their clocks
 * kept, next to the badge, and say it was deleted once it is; a row of the inbox never names it. The browser's clock is fixed an hour before the first response is due.
 */
test.describe('the SLA policy in the details', () => {
  test('the ticket and its escalation name «Premium», and say it was deleted once it is @critical', async ({ page }) => {
    const { world, tomas, policyId, ticket } = await premiumTicket();
    await page.clock.setFixedTime(new Date(Date.parse(ticket.dueAt) - 60 * 60_000));
    await signIn(page, world.agent);
    const named = message('tickets.sla.policy.named', { name: 'Premium' });
    const deleted = message('tickets.sla.policy.deleted');

    await test.step('a row of the inbox shows the badge but never the policy', async () => {
      await page.goto('/inbox');
      await expect(inboxRow(page, ticket.number).locator('[data-part="sla-badge"]')).toBeVisible();
      await expect(inboxRow(page, ticket.number).locator('[data-part="sla-applied-policy"]')).toHaveCount(0);
    });

    await test.step('the header of the ticket names «Premium» next to its badge', async () => {
      await page.goto(`/inbox/${ticket.id}`);
      await expect(page.locator('.head__line [data-part="sla-text"]')).toHaveText(message('tickets.sla.badge.onTime', { time: '1 h' }));
      await expect(ticketPolicy(page)).toHaveText(named);
    });

    await test.step('the escalation names the policy of its level clocks, on its own page', async () => {
      await page.goto(`/escalations/${ticket.escalationId}`);
      await expect(card(page, tomas).locator('[data-part="sla-badge"]')).toBeVisible();
      await expect(card(page, tomas).locator('[data-part="sla-applied-policy"]')).toHaveText(named);
    });

    await test.step('once «Premium» is deleted, the ticket and the escalation say so, without its name', async () => {
      await world.asAgent.slaPoliciesRemove(world.productId, policyId);
      await page.goto(`/inbox/${ticket.id}`);
      await expect(ticketPolicy(page)).toHaveText(deleted);
      await expect(page.locator('.head__line [data-part="sla-badge"]')).toBeVisible();
      await page.goto(`/escalations/${ticket.escalationId}`);
      await expect(card(page, tomas).locator('[data-part="sla-applied-policy"]')).toHaveText(deleted);
    });
  });
});
