import type { Locator } from '@playwright/test';

/**
 * The context menu of a ticket in the inbox (a row of the table or a card of the board), shared by the specs of the menu and of the board. The menu is a layer over the page, but it
 * stays inside the row or card in the document, so its locators are scoped to them.
 */
export const ticketMenuButton = (ticket: Locator): Locator => ticket.locator('[data-part="ticket-menu"]');
export const ticketMenu = (ticket: Locator): Locator => ticket.locator('[data-part="menu-panel"][role="menu"]');

/** Opens the menu with its «⋯» button, then «Cambiar estado», and presses the destination with that status id. */
export async function changeStatusFromMenu(ticket: Locator, statusId: string): Promise<void> {
  await ticketMenuButton(ticket).click();
  await ticket.locator('[data-part="menu-change-status"]').click();
  await ticket.locator(`[data-part="move-target"][data-status-id="${statusId}"]`).click();
}

/** Opens the menu with its «⋯» button, then «Asignar a», and presses the choice for that agent (`none`: «Sin asignar»). */
export async function assignFromMenu(ticket: Locator, agentId: string): Promise<void> {
  await ticketMenuButton(ticket).click();
  await ticket.locator('[data-part="menu-assign"]').click();
  await ticket.locator(`[data-part="assign-target"][data-agent-id="${agentId}"]`).click();
}

/** The pickers a row or a card wears in the inbox: its status seal and its assignee. */
export const statusPicker = (ticket: Locator): Locator => ticket.locator('[data-part="status-picker"]');
export const assigneePicker = (ticket: Locator): Locator => ticket.locator('[data-part="assignee-picker"]');
