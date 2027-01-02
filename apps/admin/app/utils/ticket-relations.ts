import type { RelatedTicket, TicketListItem } from '@tasuke/sdk';
import { problemMessageKey } from './problem';

/** The BFF route of the related tickets of a ticket (ADR-0076 §7): reading and relating go to it, unrelating deletes one ticket of it. */
export function relatedTicketsUrl(ticketId: string, relatedTicketId?: string): string {
  const base = `/api/tickets/${encodeURIComponent(ticketId)}/related-tickets`;
  return relatedTicketId === undefined ? base : `${base}/${encodeURIComponent(relatedTicketId)}`;
}

/** Why a ticket takes no relation as the panel can tell it: discarded, with the data of its person frozen (ADR-0191 §5) or CLOSED. Triage tickets never reach the detail of a help desk ticket; the API says that reason itself. */
export type NotRelatableReason = 'DISCARDED' | 'FROZEN' | 'CLOSED';

/** ADR-0076 §1: a ticket in triage, discarded or CLOSED takes no relation; a SOLVED one does (nothing is sent by relating it). The API decides; this only hides the action. */
export function notRelatableReason(ticket: { readonly discard: unknown; readonly statusCategory: string; readonly frozenAt?: string }): NotRelatableReason | undefined {
  if (ticket.discard !== null && ticket.discard !== undefined) return 'DISCARDED';
  if (ticket.frozenAt !== undefined) return 'FROZEN';
  return ticket.statusCategory === 'CLOSED' ? 'CLOSED' : undefined;
}

/** «Relacionar con otro ticket» is offered to the owner help desk (ADR-0076 §1, the rule of ADR-0066 §1) on a ticket that takes relations. */
export function canRelateTickets(ownerHelpDesk: boolean, ticket: { readonly discard: unknown; readonly statusCategory: string; readonly frozenAt?: string }): boolean {
  return ownerHelpDesk && notRelatableReason(ticket) === undefined;
}

/** A related ticket that is discarded, frozen or CLOSED stays listed (the relation is kept), marked with why it takes no reply. */
export const relatedMark = (ticket: Pick<RelatedTicket, 'discard' | 'statusCategory' | 'frozenAt'>): NotRelatableReason | undefined => notRelatableReason(ticket);

/** How many tickets the relate dialog offers at once: the newest ones of the help desk, or the one whose number the agent typed. */
export const CANDIDATE_PAGE_SIZE = 25;
const RELATABLE_CATEGORIES = ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED'] as const;

/** The inbox query of the relate dialog: tickets of the same product and owner help desk that take relations, newest first; with a number, that ticket only (exact, as the inbox finds it). */
export function relationCandidateQuery(origin: { readonly productId: string; readonly ownerTeamId: string }, number?: string): Record<string, string | number | string[]> {
  const query: Record<string, string | number | string[]> = { productId: origin.productId, ownerTeamId: origin.ownerTeamId, statusCategory: [...RELATABLE_CATEGORIES], sort: 'newest', limit: CANDIDATE_PAGE_SIZE };
  const typed = number?.trim().toUpperCase() ?? '';
  return typed === '' ? query : { ...query, number: typed };
}

/** What the dialog offers: never the ticket itself, one already related, or one that takes no relation (the inbox may still list it). */
export function relationCandidates(ticketId: string, related: readonly Pick<RelatedTicket, 'id'>[], items: readonly TicketListItem[]): TicketListItem[] {
  const taken = new Set([ticketId, ...related.map((ticket) => ticket.id)]);
  return items.filter((item) => !taken.has(item.id) && notRelatableReason(item) === undefined);
}

/**
 * The words of a refused relation: why the tickets cannot be related by its `reason`, that a ticket has as many related tickets as it can keep; anything else by its code
 * (`errors.<code>`). A reason the catalog has no words for says the generic error, never the code.
 */
export function relationErrorKey(code: string, reason: string | undefined, hasMessage: (key: string) => boolean): string {
  const specific = code === 'TICKET_NOT_RELATABLE' && reason !== undefined ? `tickets.related.notRelatable.${reason}` : code === 'RELATION_LIMIT_REACHED' ? 'tickets.related.limitReached' : undefined;
  if (specific !== undefined) return hasMessage(specific) ? specific : 'errors.UNKNOWN';
  return problemMessageKey(code, hasMessage);
}
