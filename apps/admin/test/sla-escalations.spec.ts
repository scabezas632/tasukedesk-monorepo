import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';
import { specialistOf } from './support/specialist';
import type { Specialist } from './support/specialist';

const ALL_DAY = [{ start: '00:00', end: '24:00' }];
const queueRow = (page: Page, number: string): Locator => page.locator('[data-part="escalation-queue"] tbody tr').filter({ hasText: number });
const mineRow = (page: Page, number: string): Locator => page.locator('[data-part="my-escalations"] tbody tr').filter({ hasText: number });

interface Escalated {
  readonly world: Workspace;
  readonly tomas: Specialist;
  /** Escalated on a normal ticket, whose clock to take it is one minute: breached a minute after, with its due moment as the API read it. */
  readonly breached: { readonly id: string; readonly number: string; readonly escalationId: string; readonly dueAt: string };
  /** Escalated on a low ticket, ten hours to take it: on time whenever the suite runs. */
  readonly onTime: { readonly id: string; readonly number: string; readonly escalationId: string };
}

/**
 * A product whose clock never closes and whose level targets to take an escalation are one minute for a normal ticket and ten hours for a low one (ADR-0058 §6): in a minute of
 * real time the API holds one escalation breached and one on time, whatever the day or the hour. Grace, of the help desk, is assigned both tickets (so they are «Mis
 * derivaciones») and is a member of the target team with her administrator role, so the breach of an escalation nobody took reaches her bell (ADR-0058 §6: the supervisors).
 */
async function oneBreachedOneOnTime(): Promise<Escalated> {
  const world = await seedWorkspace();
  const tomas = await specialistOf(world);
  await world.asAgent.teamsAddMember(tomas.teamId, { agentId: world.agent.id });
  const sla = await world.asAgent.productsSla(world.productId);
  await world.asAgent.productsConfigureSla(world.productId, {
    ...sla,
    enabled: true,
    calendar: { ...sla.calendar, weeklySchedule: { MONDAY: ALL_DAY, TUESDAY: ALL_DAY, WEDNESDAY: ALL_DAY, THURSDAY: ALL_DAY, FRIDAY: ALL_DAY, SATURDAY: ALL_DAY, SUNDAY: ALL_DAY }, holidays: [] },
    defaultLevelTargets: { ...sla.defaultLevelTargets, NORMAL: { takeMinutes: 1, resolveMinutes: 6000 }, LOW: { takeMinutes: 600, resolveMinutes: 6000 } },
    levelTargets: [],
  });
  const escalate = async (input: { body: string; subject: string; priority?: 'LOW' }) => {
    const ticket = await world.openTicket(input);
    await world.asAgent.ticketsAssign(ticket.id, { agentId: world.agent.id });
    const { escalationId } = await world.asAgent.ticketEscalationsEscalate(ticket.id, { teamId: tomas.teamId, reason: 'Falla la exportación', summary: 'El archivo sale vacío' });
    return { ...ticket, escalationId };
  };
  const late = await escalate({ body: 'No puedo exportar las obras', subject: 'Exportar obras' });
  const onTime = await escalate({ body: 'Quisiera un informe nuevo cuando se pueda', subject: 'Informe nuevo', priority: 'LOW' });
  await expect
    .poll(async () => (await world.asAgent.escalationsGet(late.escalationId)).sla?.take?.standing, { message: 'the API reads the one-minute clock to take it as breached', timeout: 120_000, intervals: [5_000] })
    .toBe('BREACHED');
  const dueAt = (await world.asAgent.escalationsGet(late.escalationId)).sla?.take?.dueAt;
  if (dueAt === undefined) throw new Error('the breached escalation has no due moment');
  return { world, tomas, breached: { ...late, dueAt }, onTime };
}

/**
 * The level targets of the escalations in the panel (ADR-0058 §6), on the real API: the badge of the most urgent clock in the team queue, in «Mis derivaciones» and in the
 * escalation itself, and the bell that names the clock. The browser's clock is fixed after the due moment, so the badges read the same words on every run.
 */
test.describe('the SLA of the escalations', () => {
  test('a breached escalation wears its badge in the team queue, in «Mis derivaciones» and in the bell @critical', async ({ page }) => {
    test.setTimeout(240_000);
    const { world, tomas, breached, onTime } = await oneBreachedOneOnTime();
    await page.clock.setFixedTime(new Date(Date.parse(breached.dueAt) + 125 * 60_000));
    await signIn(page, world.agent);
    const breachedText = message('tickets.sla.badge.breached', { time: '2 h 5 min' });

    await test.step('the team queue says where each escalation stands, with the clock to take it as its title', async () => {
      await page.goto(`/escalations?teamId=${tomas.teamId}`);
      const badge = queueRow(page, breached.number).locator('[data-part="sla-badge"]');
      await expect(badge.locator('[data-part="sla-text"]')).toHaveText(breachedText);
      await expect(badge).toHaveAttribute('title', new RegExp(`^${message('tickets.sla.clock.take')} · `));
      await expect(queueRow(page, onTime.number).locator('[data-part="sla-text"]')).toHaveText(new RegExp(`^${message('tickets.sla.badge.onTime', { time: '' })}`));
    });

    await test.step('the escalation itself shows the same badge', async () => {
      await queueRow(page, breached.number).getByRole('link', { name: breached.number }).click();
      await expect(page).toHaveURL(new RegExp(`/escalations/${breached.escalationId}$`));
      await expect(page.getByRole('article', { name: message('escalations.card.label', { team: tomas.teamName }) }).locator('[data-part="sla-text"]')).toHaveText(breachedText);
    });

    await test.step('«Mis derivaciones» shows it next to the state', async () => {
      await page.goto('/my-escalations');
      await expect(mineRow(page, breached.number).locator('[data-part="sla-text"]')).toHaveText(breachedText);
      await expect(mineRow(page, onTime.number).locator('[data-part="sla-badge"]')).toHaveAttribute('data-tone', 'onTime');
    });

    await test.step('the bell names the clock the escalation breached', async () => {
      await expect
        .poll(async () => (await world.asAgent.myNotificationsList()).items.some((notice) => notice.kind === 'ESCALATION_SLA_BREACHED' && notice.ticketId === breached.id && notice.slaClock === 'TAKE'), {
          message: 'the breach notice reached the supervisors of the team',
          timeout: 60_000,
        })
        .toBe(true);
      await page.reload();
      await page.locator('[data-part="bell"]').click();
      await expect(page.locator('[data-part="notification-text"]').filter({ hasText: message('shell.notifications.slaKind.ESCALATION_SLA_BREACHED.TAKE', { number: breached.number }) })).toHaveCount(1);
      await page.keyboard.press('Escape');
    });

    await test.step('on a 320 px phone both lists reflow with the badge inside its row, without pushing the page sideways', async () => {
      await page.setViewportSize({ width: 320, height: 720 });
      for (const [path, row] of [[`/escalations?teamId=${tomas.teamId}`, queueRow], ['/my-escalations', mineRow]] as const) {
        await page.goto(path);
        const target = row(page, breached.number);
        await expect(target.locator('[data-part="sla-badge"]')).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${path} does not scroll sideways`).toBe(true);
        const [rowBox, badgeBox] = await Promise.all([target.boundingBox(), target.locator('[data-part="sla-badge"]').boundingBox()]);
        expect(rowBox && badgeBox && badgeBox.x + badgeBox.width <= rowBox.x + rowBox.width + 0.5, `the badge stays inside its row on ${path}`).toBe(true);
      }
    });
  });
});
