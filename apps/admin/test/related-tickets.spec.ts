import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import { specialistOf } from './support/specialist';

const detail = (page: Page): Locator => page.getByRole('region', { name: message('tickets.detail.label') });
const related = (page: Page): Locator => detail(page).locator('[data-part="related-tickets"]');
const dialog = (page: Page, title: string): Locator => page.getByRole('dialog', { name: message(title) });
const views = (page: Page): Locator => detail(page).getByRole('radiogroup', { name: message('tickets.activity.label') });
const view = (page: Page, name: 'conversation' | 'history'): Locator => views(page).getByRole('radio', { name: message(`tickets.activity.views.${name}`) });
const history = (page: Page): Locator => detail(page).getByRole('list', { name: message('tickets.activity.historyLabel') });
const factText = (key: string): string => message(`tickets.activity.${key}.summary`, { actor: '' }).trim();

/** The history is a projection of the outbox (ADR-0067 §6): a fact lands a moment after the change, so the view is chosen again until it shows, never with a sleep. */
async function historyShows(page: Page, text: string): Promise<void> {
  const line = history(page).getByRole('button', { name: new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) });
  await expect(async () => {
    await view(page, 'conversation').click();
    await view(page, 'history').click();
    await expect(line.first()).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 20_000 });
}

/** Opens a ticket in the detail and waits until its related tickets were read, so «no section» means «no related tickets», not a read on its way. */
async function openTicket(page: Page, ticket: { id: string; number: string }): Promise<void> {
  const read = page.waitForResponse((response) => response.request().method() === 'GET' && new URL(response.url()).pathname === `/api/tickets/${ticket.id}/related-tickets`);
  await page.goto(`/inbox/${ticket.id}`);
  await expect(detail(page).locator('[data-part="number"]')).toHaveText(ticket.number);
  expect((await read).ok()).toBe(true);
}

/**
 * Related tickets without an escalation (ADR-0076 §1, §2, §8), on the real API: the help desk relates two tickets from «Más acciones», both histories tell it, the relation is removed,
 * and once related again, escalating one of them links the other to the escalation.
 */
test.describe('related tickets', () => {
  test('the help desk relates two tickets, sees it in both histories, unrelates them, and escalating one links the other @critical', async ({ page }) => {
    test.setTimeout(90_000);
    const world = await seedWorkspace();
    const tomas = await specialistOf(world);
    const main = await world.openTicket({ body: 'El portal no carga', subject: 'Caída del portal' });
    const other = await world.openTicket({ body: 'No puedo entrar al portal', subject: 'Portal caído' });
    await signIn(page, world.agent);

    await test.step('relates the second ticket from «Más acciones», with the advice to use one main ticket', async () => {
      await openTicket(page, main);
      await expect(related(page)).toHaveCount(0); // no relations yet: no section
      await detail(page).getByRole('button', { name: message('tickets.actions.more') }).click();
      await page.getByRole('button', { name: message('tickets.related.relate.action') }).click();
      const relate = dialog(page, 'tickets.related.relate.title');
      await expect(relate.locator('[data-part="relate-guidance"]')).toHaveText(message('tickets.related.relate.guidance'));
      await relate.getByRole('textbox', { name: message('tickets.related.relate.number') }).fill(other.number);
      await relate.getByRole('button', { name: message('tickets.related.relate.find') }).click();
      await relate.getByRole('radio', { name: new RegExp(other.number) }).check();
      await relate.getByRole('button', { name: message('tickets.related.relate.submit') }).click();
      await expect(relate).toHaveCount(0);
      await expect(related(page).locator(`[data-related-ticket="${other.id}"]`)).toContainText('Portal caído');
    });

    await test.step('both tickets tell the relation in their history, and each lists the other', async () => {
      await historyShows(page, factText('TICKET_RELATED'));
      await related(page).getByRole('link', { name: message('tickets.related.open', { number: other.number }) }).click();
      await expect(detail(page).locator('[data-part="number"]')).toHaveText(other.number);
      await expect(related(page).locator(`[data-related-ticket="${main.id}"]`)).toContainText('Caída del portal');
      await historyShows(page, factText('TICKET_RELATED'));
    });

    await test.step('removes the relation after a confirmation, and the history tells it', async () => {
      await related(page).getByRole('button', { name: message('tickets.related.unrelate.label', { number: main.number }) }).click();
      const unrelate = dialog(page, 'tickets.related.unrelate.title');
      await unrelate.getByRole('button', { name: message('tickets.related.unrelate.submit') }).click();
      await expect(unrelate).toHaveCount(0);
      await expect(related(page)).toHaveCount(0);
      await historyShows(page, factText('TICKET_UNRELATED'));
    });

    await test.step('related again, escalating the main ticket says the other will be linked, and links it', async () => {
      await world.asAgent.relatedTicketsRelate(main.id, { relatedTicketId: other.id });
      await openTicket(page, main);
      await expect(related(page).locator(`[data-related-ticket="${other.id}"]`)).toHaveCount(1);
      await detail(page).getByRole('button', { name: message('escalations.panel.escalate') }).click();
      const escalate = dialog(page, 'escalations.dialog.escalate.title');
      await expect(escalate.locator('[data-part="escalate-related"]')).toHaveText(message('escalations.dialog.escalate.related', { count: 1 }).split(' | ')[0]!);
      await escalate.getByLabel(message('escalations.dialog.escalate.team')).selectOption({ label: `${tomas.teamName} · ${message('escalations.card.level', { level: 2 })}` });
      await escalate.getByLabel(message('escalations.dialog.escalate.reason')).fill('Caída');
      await escalate.getByLabel(message('escalations.dialog.escalate.summary')).fill('El portal no carga para varios clientes');
      await escalate.getByRole('button', { name: message('escalations.dialog.escalate.submit') }).click();
      await expect(escalate).toHaveCount(0);
      // The related ticket is linked by a scheduler task a moment after the escalation (ADR-0076 §2): the escalation page lists it once it is.
      let escalationId: string | undefined;
      await expect.poll(async () => (escalationId = (await world.asAgent.ticketEscalationsList(other.id)).items[0]?.id), { timeout: 20_000 }).toBeDefined();
      await page.goto(`/escalations/${escalationId!}`);
      const rows = page.locator('[data-linked-ticket]');
      await expect(rows).toHaveCount(2);
      await expect(rows.filter({ hasText: other.number })).toHaveCount(1);
    });
  });
});
