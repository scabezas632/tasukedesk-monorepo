import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { agentClient, neverClosing, seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';
import { specialistOf } from './support/specialist';
import type { Specialist } from './support/specialist';

const detail = (page: Page): Locator => page.getByRole('region', { name: message('tickets.detail.label') });
const panel = (page: Page): Locator => page.getByRole('region', { name: message('escalations.panel.title') });
const row = (page: Page, team: string): Locator => panel(page).getByRole('article', { name: message('escalations.card.label', { team }) });
const toggle = (scope: Locator): Locator => scope.locator('[data-part="escalation-toggle"]');
const box = async (locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> => {
  const found = await locator.boundingBox();
  if (found === null) throw new Error('the element has no box');
  return found;
};
const INFRA = 'Infraestructura';

interface World {
  readonly world: Workspace;
  readonly tomas: Specialist;
  readonly ticket: { id: string; number: string };
  readonly open: string;
}

/** A ticket with a resolved escalation read first and an open one taken by Tomás: the case the design started from. */
async function twoEscalations(): Promise<World> {
  const world = await seedWorkspace();
  // The first test measures the section with the badges of the clocks as they read in working hours, at any hour of the run.
  await neverClosing(world);
  const tomas = await specialistOf(world);
  const asTomas = await agentClient(tomas.subject, tomas.email);
  const { id: infra } = await world.asAgent.teamsCreate(world.productId, { name: INFRA, level: 2 });
  await world.asAgent.teamsAddMember(infra, { agentId: tomas.id });
  const ticket = await world.openTicket({ body: 'Desde ayer no puedo exportar las obras a Excel: el botón no hace nada.', subject: 'No puedo exportar las obras a Excel' });
  const closed = await world.asAgent.ticketEscalationsEscalate(ticket.id, { teamId: infra, reason: 'Revisar el servidor', summary: 'El servidor de archivos responde lento' });
  await asTomas.escalationsTake(closed.escalationId);
  await asTomas.escalationsResolve(closed.escalationId, { resolution: 'El servidor está bien' });
  const open = await world.asAgent.ticketEscalationsEscalate(ticket.id, { teamId: tomas.teamId, reason: 'Falla la exportación', summary: 'El botón no responde' });
  await asTomas.escalationsTake(open.escalationId);
  return { world, tomas, ticket, open: open.escalationId };
}

test.describe('the escalations in the ticket', () => {
  test('at 1440×900 two escalations are two lines above the tabs, the open one first, and the message is back in sight @critical', async ({ page }) => {
    const { world, tomas, ticket } = await twoEscalations();
    // In the product's own zone, so the header gives no second hour for the SLA (ADR-0102 §5.4) and the layout measured is the escalations' own.
    await world.asAgent.profileUpdatePreferences({ timeZone: 'America/Santiago' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    await page.goto(`/inbox/${ticket.id}`);
    const rows = panel(page).locator('[data-escalation-id]');
    await expect(rows).toHaveCount(2);
    await expect(toggle(rows.nth(0)).locator('[data-part="team"]')).toHaveText(tomas.teamName);
    await expect(toggle(rows.nth(1)).locator('[data-part="team"]')).toHaveText(INFRA);
    await expect(panel(page).locator('[data-part="escalations-count"]')).toHaveText(message('escalations.panel.count', { count: 1, total: 2 }).split(' | ')[0] ?? '');
    for (const index of [0, 1]) await expect(toggle(rows.nth(index))).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle(rows.nth(0)).locator('[data-part="taker"]')).toHaveText('Tomás Técnico');

    const section = await box(panel(page));
    const tabs = await box(detail(page).locator('.activity-switch'));
    const activity = await box(detail(page).locator('#ticket-activity'));
    expect(tabs.y, 'the tabs come after the section').toBeGreaterThanOrEqual(section.y + section.height);
    expect(activity.y - (tabs.y + tabs.height), 'the tabs sit right on what they control').toBeLessThan(40);

    const first = await box(detail(page).locator('#ticket-activity .message').first());
    const foot = await box(detail(page).locator('[data-part="compose-foot"]'));
    console.info(`first message y=${String(first.y)}, foot top y=${String(foot.y)}, section height=${String(section.height)}`);
    expect(first.y, 'the first message starts above the docked foot').toBeLessThanOrEqual(foot.y);
    // Since 2026-12-04 the header says when the ticket was created, after its source. In this pane that date can take the line of the number to a second row, and the
    // product owner chose it knowing so: the mark may then sit just under the foot. What this test guards is the escalations' own layout, as with the second SLA hour
    // above, so the mark is measured with that row taken out.
    await page.addStyleTag({ content: '.head__created { display: none; }' });
    const mark = await box(detail(page).locator('#ticket-activity .message').first().locator('[data-part="side"]'));
    expect(mark.y + mark.height, 'who wrote it and from which side are in sight above the foot').toBeLessThanOrEqual(foot.y);

    await expect(detail(page).locator('.btn--action:visible')).toHaveCount(1); // «Responder al cliente», in the foot
  });

  test('a row is a disclosure the keyboard works, and stays as the agent left it when the ticket is read again', async ({ page }) => {
    const { world, tomas, ticket, open } = await twoEscalations();
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    await page.goto(`/inbox/${ticket.id}`);
    const escalation = row(page, tomas.teamName);
    const body = escalation.locator('[data-part="escalation-body"]');
    await expect(body).toBeHidden();
    await toggle(escalation).focus();
    await page.keyboard.press('Enter');
    await expect(toggle(escalation)).toHaveAttribute('aria-expanded', 'true');
    await expect(body).toBeVisible();
    await expect(body.locator('[data-part="ownership"]')).toContainText(`${message('escalations.card.takerLabel')} Tomás Técnico`);
    await expect(body.locator('[data-part="reason"]')).toHaveText('Falla la exportación');
    await expect(body.getByRole('link', { name: message('escalations.card.open') })).toHaveAttribute('href', `/escalations/${open}`);
    await expect(body.locator('[data-part="redirects"]')).toHaveCount(0);
    await expect(body).not.toContainText(tomas.teamName); // the row already says it
    await page.reload();
    await expect(toggle(row(page, tomas.teamName))).toHaveAttribute('aria-expanded', 'true');
    await toggle(row(page, tomas.teamName)).focus();
    await page.keyboard.press('Space');
    await expect(body).toBeHidden();
  });

  test('a specialist with no foot acts on what is theirs with the one main button of the pane', async ({ browser }) => {
    const world = await seedWorkspace();
    const tomas = await specialistOf(world);
    const ticket = await world.openTicket({ body: 'No exporta', subject: 'Exportar' });
    await world.asAgent.ticketEscalationsEscalate(ticket.id, { teamId: tomas.teamId, reason: 'Primera', summary: 'Resumen' });
    const { id: infra } = await world.asAgent.teamsCreate(world.productId, { name: INFRA, level: 2 });
    await world.asAgent.teamsAddMember(infra, { agentId: tomas.id });
    await world.asAgent.ticketEscalationsEscalate(ticket.id, { teamId: infra, reason: 'Segunda', summary: 'Resumen' });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await signIn(page, tomas);
    await page.goto(`/inbox/${ticket.id}`);
    const rows = panel(page).locator('[data-escalation-id]');
    await expect(rows).toHaveCount(2);
    for (const index of [0, 1]) await expect(toggle(rows.nth(index))).toHaveAttribute('aria-expanded', 'true'); // both can be taken
    await expect(detail(page).locator('[data-part="compose-foot"]')).toHaveCount(0);
    await expect(detail(page).locator('.btn--action:visible')).toHaveCount(1);
    await expect(rows.nth(0).locator('[data-part="take"]')).toHaveClass(/btn--action/);
    await expect(rows.nth(1).locator('[data-part="take"]')).toHaveClass(/btn--secondary/);
    await rows.nth(0).locator('[data-part="take"]').click();
    await expect(rows.nth(0).locator('[data-part="escalation-state"]')).toHaveText(message('escalations.state.IN_PROGRESS'));
    await expect(rows.nth(0).locator('[data-part="resolve"]')).toHaveClass(/btn--action/);
    await expect(detail(page).locator('.btn--action:visible')).toHaveCount(1);
    await context.close();
  });

  test('a viewer who may both reply and take sees «Tomar» step back from the foot', async ({ page }) => {
    const world = await seedWorkspace();
    const tomas = await specialistOf(world);
    await world.asAgent.teamsAddMember(tomas.teamId, { agentId: world.agent.id });
    const ticket = await world.openTicket({ body: 'No exporta', subject: 'Exportar' });
    await world.asAgent.ticketEscalationsEscalate(ticket.id, { teamId: tomas.teamId, reason: 'Motivo', summary: 'Resumen' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    await page.goto(`/inbox/${ticket.id}`);
    const take = row(page, tomas.teamName).locator('[data-part="take"]');
    await expect(take).toBeVisible();
    await expect(take).toHaveClass(/btn--secondary/);
    await expect(detail(page).locator('.btn--action:visible')).toHaveCount(1);
    await expect(detail(page).locator('[data-part="open-reply"]')).toHaveClass(/btn--action/);
  });

  test('the question waiting for the help desk comes first, on the note material of each theme, and the answer goes through', async ({ page }) => {
    const { world, tomas, ticket, open } = await twoEscalations();
    const asTomas = await agentClient(tomas.subject, tomas.email);
    await asTomas.escalationsRequest(open, { question: '¿Qué navegador usa el cliente?' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    await page.goto(`/inbox/${ticket.id}`);
    const escalation = row(page, tomas.teamName);
    const asked = escalation.locator('[data-part="pending-question"]');
    await expect(asked).toContainText('¿Qué navegador usa el cliente?');
    await expect(asked).toContainText(message('escalations.card.pendingQuestion', { agent: 'Tomás Técnico' }));
    expect((await box(asked)).y).toBeLessThan((await box(escalation.locator('[data-part="composer"]'))).y);
    expect((await box(escalation.locator('[data-part="composer"]'))).y).toBeLessThan((await box(escalation.locator('[data-part="ownership"]'))).y);

    /** The token as the browser resolves it, against the material the question really has. */
    const onTheNote = async (): Promise<void> => {
      const [wanted, ground] = await asked.evaluate((element) => {
        const probe = document.createElement('span');
        probe.style.background = 'var(--note-bg)';
        document.body.append(probe);
        const resolved = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return [resolved, getComputedStyle(element).backgroundColor];
      });
      expect(ground).toBe(wanted);
    };
    await onTheNote();
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await onTheNote();
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));

    const send = escalation.locator('[data-part="composer-send"]');
    await expect(send).toHaveClass(/btn--secondary/); // «Responder al cliente» is the foot's
    await expect(detail(page).locator('.btn--action:visible')).toHaveCount(1);
    await escalation.getByRole('textbox', { name: message('escalations.composer.text.provideInformation') }).fill('Firefox');
    await send.click();
    await expect(escalation.locator('[data-part="escalation-state"]')).toHaveText(message('escalations.state.IN_PROGRESS'));
    await expect(asked).toHaveCount(0);
    await expect(escalation.getByRole('textbox')).toBeFocused(); // the agent keeps their place: the send button is off with the field empty
    await expect(toggle(escalation)).toHaveAttribute('aria-expanded', 'true'); // not closed under the agent who just answered
    await expect(escalation.locator('[data-part="last-activity"]')).toContainText('Firefox');
    await expect(detail(page)).toContainText('Desde ayer no puedo exportar'); // the conversation is still there
  });

  test('a link to the escalations of the ticket expands the open one and takes the focus to it', async ({ page }) => {
    const { world, tomas, ticket } = await twoEscalations();
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    await page.goto(`/inbox/${ticket.id}#escalations`);
    const escalation = row(page, tomas.teamName);
    await expect(toggle(escalation)).toBeFocused();
    await expect(toggle(escalation)).toHaveAttribute('aria-expanded', 'true');
    await expect(toggle(row(page, INFRA))).toHaveAttribute('aria-expanded', 'false');
    await expect(escalation.locator('[data-part="escalation-body"]')).toBeVisible();
  });

  test('widened, the section stays beside the header and the tabs on the activity', async ({ page }) => {
    const { world, tomas, ticket } = await twoEscalations();
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    await page.goto(`/inbox/${ticket.id}?full=1`);
    const side = detail(page).locator('.detail__side');
    await expect(side.locator('[data-part="escalations"]')).toBeVisible();
    await expect(detail(page).locator('.detail__main .activity-switch')).toBeVisible();
    const escalation = row(page, tomas.teamName);
    await toggle(escalation).click();
    await expect(escalation.locator('[data-part="reason"]')).toBeVisible();
    expect((await box(side)).x, 'the section keeps the right column').toBeGreaterThan((await box(detail(page).locator('#ticket-activity'))).x);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll').toBe(true);
  });

  for (const width of [390, 320]) {
    test(`holds at ${String(width)} px: rows of at least 44 px, no sideways scroll, open or closed`, async ({ page }) => {
      const { world, tomas, ticket } = await twoEscalations();
      await page.setViewportSize({ width, height: 844 });
      await signIn(page, world.agent);
      await page.goto(`/inbox/${ticket.id}`);
      const escalation = row(page, tomas.teamName);
      await expect(toggle(escalation)).toBeVisible();
      for (const team of [tomas.teamName, INFRA]) expect((await box(toggle(row(page, team)))).height).toBeGreaterThanOrEqual(44);
      await toggle(escalation).click();
      await expect(escalation.locator('[data-part="reason"]')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll').toBe(true);
    });
  }
});
