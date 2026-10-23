import { expect, test } from '@playwright/test';
import type { Locator, Page, Response } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';
import { assignFromMenu, assigneePicker, statusPicker } from './support/ticket-menu';

/**
 * The decision of 2026-10-23 («Celda + menú»): in the inbox an agent changes the assignee and the status of a ticket from the list. The status seal and the assignee of a row are
 * pickers, the assignee of a card too, and the ticket menu gains «Asignar a ›» for the keyboard and touch. Every change waits for the API, then the list is read again.
 */
const row = (page: Page, ticketId: string): Locator => page.locator(`tbody [data-ticket-id="${ticketId}"]`);
const card = (page: Page, ticketId: string): Locator => page.locator(`.kanban [data-ticket-id="${ticketId}"]`);
const announcer = (page: Page): Locator => page.locator('[data-part="move-announcer"]');

const assignment = (page: Page, ticketId: string): Promise<Response> =>
  page.waitForResponse((response) => response.url().endsWith(`/api/tickets/${ticketId}/assignee`) && response.request().method() === 'PUT');

/** Who has a ticket as the API leaves it. */
async function assigneeBecomes(world: Workspace, ticketId: string, expected: string | null): Promise<void> {
  await expect
    .poll(async () => {
      const ticket = await world.asAgent.ticketsGet(ticketId);
      return ticket.viewer === 'AGENT' ? ticket.assigneeId : 'not an agent view';
    })
    .toBe(expected);
}

test.describe('changing the assignee and the status from the inbox list', () => {
  test('gives a row\'s ticket to the agent from its assignee cell, takes it away with the keyboard, and the row follows @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const ticket = await world.openTicket({ body: 'No puedo iniciar sesión desde ayer', subject: 'Sin acceso' });
    await signIn(page, world.agent);
    const picker = assigneePicker(row(page, ticket.id));
    await expect(picker).toHaveAccessibleName(message('inbox.picker.assignee', { number: ticket.number, name: message('inbox.row.unassigned') }));

    await test.step('a press opens the people right there, «Asignarme» first and «Sin asignar» checked; «Asignarme» goes through the API', async () => {
      await picker.click();
      const choices = row(page, ticket.id).locator('[data-part="picker-assign-target"]');
      await expect(choices.first()).toBeFocused();
      await expect(choices.first()).toHaveText(message('inbox.assign.me'));
      await expect(choices.last()).toHaveText(message('inbox.row.unassigned'));
      await expect(choices.last()).toHaveAttribute('aria-checked', 'true');
      const answer = assignment(page, ticket.id);
      await choices.first().click();
      expect((await answer).ok()).toBe(true);
      await assigneeBecomes(world, ticket.id, world.agent.id);
      await expect(row(page, ticket.id).locator('[data-part="assignee"]')).toHaveText('Grace Hopper');
      await expect(announcer(page)).toHaveText(message('inbox.assign.assigned', { number: ticket.number, name: 'Grace Hopper' }));
      await expect(picker).toBeFocused(); // the focus is back on the cell's button
    });

    await test.step('Enter opens it from the keyboard, End reaches «Sin asignar», Enter takes the ticket away', async () => {
      await page.keyboard.press('Enter');
      await expect(row(page, ticket.id).locator('[data-part="picker-assign-target"]').first()).toBeFocused();
      await page.keyboard.press('End');
      const answer = assignment(page, ticket.id);
      await page.keyboard.press('Enter');
      expect((await answer).ok()).toBe(true);
      await assigneeBecomes(world, ticket.id, null);
      await expect(row(page, ticket.id).locator('[data-part="assignee"]')).toHaveText(message('inbox.row.unassigned'));
      await expect(announcer(page)).toHaveText(message('inbox.assign.unassigned', { number: ticket.number }));
    });

    await test.step('Escape closes it without a change and the row link was never followed', async () => {
      await picker.click();
      await page.keyboard.press('Escape');
      await expect(row(page, ticket.id).locator('[data-part="picker-assign-target"]')).toHaveCount(0);
      await expect(picker).toBeFocused();
      await expect(page).toHaveURL(/\/inbox$/);
    });
  });

  test('changes the status of a row from its seal, through the same moves as «Cambiar estado» @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const ticket = await world.openTicket({ body: 'No me llega el correo de confirmación', subject: 'Sin correo' });
    await signIn(page, world.agent);
    const seal = statusPicker(row(page, ticket.id));
    await expect(seal).toHaveAccessibleName(message('inbox.picker.status', { number: ticket.number, status: 'Nuevo' }));
    await seal.click();
    const target = row(page, ticket.id).locator('[data-part="picker-status-target"]', { hasText: 'En progreso' });
    await expect(target).toBeVisible();
    const answer = page.waitForResponse((response) => response.url().endsWith(`/api/tickets/${ticket.id}/transitions`) && response.request().method() === 'POST');
    await target.click();
    expect((await answer).ok()).toBe(true);
    await expect(row(page, ticket.id).locator('.row__seal [data-part="status"]')).toHaveText('En progreso');
    await expect(announcer(page)).toHaveText(message('inbox.kanban.move.moved', { number: ticket.number, status: 'En progreso' }));
    await expect(page).toHaveURL(/\/inbox$/); // the seal opened its picker, not the ticket
  });

  test('gives a card\'s ticket to the agent from «Asignar a» of its menu on the board, and the card follows', async ({ page }) => {
    const world = await seedWorkspace();
    const ticket = await world.openTicket({ body: 'La factura sale en blanco', subject: 'Factura vacía' });
    await signIn(page, world.agent);
    await page.locator('[data-layout="kanban"]').click();
    await expect(card(page, ticket.id)).toBeVisible();
    const answer = assignment(page, ticket.id);
    await assignFromMenu(card(page, ticket.id), world.agent.id);
    expect((await answer).ok()).toBe(true);
    await assigneeBecomes(world, ticket.id, world.agent.id);
    await expect(card(page, ticket.id).locator('[data-part="assignee"]')).toHaveText('Grace Hopper');
    await expect(announcer(page)).toHaveText(message('inbox.assign.assigned', { number: ticket.number, name: 'Grace Hopper' }));
  });
});
