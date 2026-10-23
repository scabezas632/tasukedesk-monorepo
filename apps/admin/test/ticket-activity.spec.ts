import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import { specialistOf } from './support/specialist';

const detail = (page: Page): Locator => page.getByRole('region', { name: message('tickets.detail.label') });
const views = (page: Page): Locator => detail(page).getByRole('radiogroup', { name: message('tickets.activity.label') });
const view = (page: Page, name: 'conversation' | 'history' | 'all'): Locator => views(page).getByRole('radio', { name: message(`tickets.activity.views.${name}`) });
const history = (page: Page): Locator => detail(page).getByRole('list', { name: message('tickets.activity.historyLabel') });
const dialog = (page: Page, title: string): Locator => page.getByRole('dialog', { name: message(title) });
/** What a line says after the actor's name: the actor is whoever acted, the rest is the fact. */
const factText = (key: string, values: Record<string, string> = {}): string => message(`tickets.activity.${key}.summary`, { ...values, actor: '' }).trim();

/**
 * The history is a projection of the outbox (ADR-0067 §6): a fact lands a moment after the change. Choosing «Historial» again reads it again, so the line is waited for that way,
 * never with a sleep.
 */
async function historyShows(page: Page, text: string): Promise<Locator> {
  const line = history(page).getByRole('button', { name: new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) });
  await expect(async () => {
    await view(page, 'conversation').click();
    await view(page, 'history').click();
    await expect(line).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 20_000 });
  return line;
}

test.describe('the activity of a ticket (ADR-0067)', () => {
  test('opens on «Conversación», switches between the views and remembers the last one @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const ticket = await world.openTicket({ body: 'No puedo entrar al panel', subject: 'Sin acceso' });
    await signIn(page, world.agent);
    await page.goto(`/inbox/${ticket.id}`);
    await expect(detail(page).locator('[data-part="number"]')).toHaveText(ticket.number);

    await test.step('«Conversación» is the conversation, as it was', async () => {
      await expect(view(page, 'conversation')).toHaveAttribute('aria-checked', 'true');
      await expect(detail(page).getByRole('article', { name: message('tickets.message.customerOf', { author: 'Jane Customer' }) })).toBeVisible();
      await expect(history(page)).toHaveCount(0);
    });

    await test.step('«Historial» shows the facts only, each line unfolding its detail', async () => {
      const opened = await historyShows(page, factText('TICKET_OPENED'));
      await expect(detail(page).getByRole('article')).toHaveCount(0);
      await expect(opened).toHaveAttribute('aria-expanded', 'false');
      await opened.press('Enter');
      await expect(opened).toHaveAttribute('aria-expanded', 'true');
      const controls = await opened.getAttribute('aria-controls');
      await expect(page.locator(`[id="${controls ?? ''}"]`)).toContainText('Jane Customer'); // the contact by name, never by address
    });

    await test.step('«Todo» shows the messages and the facts together, and the choice survives a reload', async () => {
      await view(page, 'history').press('ArrowRight');
      await expect(view(page, 'all')).toHaveAttribute('aria-checked', 'true');
      await expect(view(page, 'all')).toBeFocused();
      await expect(detail(page).getByRole('article', { name: message('tickets.message.customerOf', { author: 'Jane Customer' }) })).toBeVisible();
      await expect(detail(page).getByRole('list', { name: message('tickets.activity.allLabel') }).getByRole('button', { name: new RegExp(factText('TICKET_OPENED')) })).toBeVisible();
      await page.reload();
      await expect(view(page, 'all')).toHaveAttribute('aria-checked', 'true');
    });
  });

  test('linking a ticket to an escalation shows «vinculó» in the history of that ticket, and the specialist reads it without changing anything @critical', async ({ page, browser }) => {
    const world = await seedWorkspace();
    const tomas = await specialistOf(world);
    const origin = await world.openTicket({ body: 'No puedo exportar las obras', subject: 'Exportar obras' });
    const second = await world.openTicket({ body: 'Tampoco exporta', subject: 'Exportación' });
    await world.asAgent.ticketEscalationsEscalate(origin.id, { teamId: tomas.teamId, reason: 'Exportación', summary: 'Falla la exportación' });
    const linked = factText('TICKET_LINKED', { team: tomas.teamName });

    await test.step('the help desk links the second ticket and finds the fact in its history', async () => {
      await signIn(page, world.agent);
      await page.goto(`/inbox/${second.id}`);
      await expect(detail(page).locator('[data-part="number"]')).toHaveText(second.number);
      await detail(page).getByRole('button', { name: message('tickets.actions.more') }).click();
      await page.getByRole('button', { name: message('escalations.link.action') }).click();
      const link = dialog(page, 'escalations.link.title');
      await link.getByLabel(message('escalations.link.escalation')).selectOption({ label: message('escalations.link.option', { team: tomas.teamName, tickets: origin.number }) });
      await link.getByRole('button', { name: message('escalations.link.submit') }).click();
      await expect(link).toHaveCount(0);
      const line = await historyShows(page, linked);
      await expect(line).toContainText(world.agent.displayName);
    });

    await test.step('the origin ticket does not tell the link of another ticket', async () => {
      await page.goto(`/inbox/${origin.id}`);
      await historyShows(page, factText('ESCALATION_OPENED', { team: tomas.teamName }));
      await expect(history(page).getByRole('button', { name: new RegExp(linked) })).toHaveCount(0);
    });

    const other = await browser.newContext();
    const specialist = await other.newPage();
    await test.step('the specialist reads the history of the linked ticket: lines that unfold, and nothing to change', async () => {
      await signIn(specialist, tomas);
      await specialist.goto(`/inbox/${second.id}`);
      await expect(detail(specialist).locator('[data-part="escalation-access"]')).toHaveText(message('escalations.panel.readOnly'));
      const line = await historyShows(specialist, linked);
      await line.click();
      await expect(line).toHaveAttribute('aria-expanded', 'true');
      await expect(history(specialist).getByRole('textbox')).toHaveCount(0);
      await expect(history(specialist).getByRole('combobox')).toHaveCount(0);
      await expect(detail(specialist).getByRole('textbox')).toHaveCount(1); // no reply, no ticket note: the one text box is the open escalation's composer
      await expect(detail(specialist).locator('[data-part="composer"]').getByRole('textbox')).toHaveCount(1);
    });
    await other.close();
  });
});
