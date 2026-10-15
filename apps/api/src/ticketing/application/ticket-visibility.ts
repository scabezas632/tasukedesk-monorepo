import type { TicketVisibilityScope } from './ports/ticket-list.reader.js';

/**
 * The rule of `TicketAccessPolicy.viewerOf` for an agent, applied to a scope: a ticket with a product and an owner team is visible when the
 * agent is `SUPERVISOR` or more in its product (every team of it), or has a role in it and belongs to its OWNER team. The in-memory reader
 * applies it to its rows; the Mongo reader writes the same rule as a query, and the contract of the reader runs both against the same tickets.
 * A test checks it against `viewerOf` for every actor and ticket.
 */
export function canSeeInScope(scope: TicketVisibilityScope, ticket: { readonly id?: string; readonly productId: string | null; readonly ownerTeamId: string | null }): boolean {
  const { productId, ownerTeamId } = ticket;
  if (productId === null || ownerTeamId === null) return false;
  // ADR-0055 §6: a ticket read through an escalation, in a product where the agent has a role (only a history fills `readableTicketIds`).
  const readable = ticket.id !== undefined && (scope.readableTicketIds ?? []).includes(ticket.id) && scope.memberProductIds.includes(productId);
  return readable || scope.supervisedProductIds.includes(productId) || (scope.memberProductIds.includes(productId) && scope.teamIds.includes(ownerTeamId));
}
