import type { TicketOriginLinkKind } from '@tasuke/sdk';

/** What a link to a ticket may ask for: its escalations, or its requests to other products (ADR-0110), in view (the detail scrolls to them). */
export interface TicketPathOptions {
  readonly escalations?: boolean;
  readonly internalRequests?: boolean;
}

const hashOf = (options: TicketPathOptions): string => (options.escalations === true ? '#escalations' : options.internalRequests === true ? '#internal-requests' : '');

/** The path of a ticket in the panel: its detail in the inbox, by id alone (no filter of the inbox applies to it). The one place that writes it, for every link that opens a ticket. */
export const ticketPath = (ticketId: string, options: TicketPathOptions = {}): string => `/inbox/${encodeURIComponent(ticketId)}${hashOf(options)}`;

/** The whole address of a ticket on the panel's `origin`, to paste anywhere (a chat, an e-mail, another browser): whoever opens it signs in first and lands on the ticket. */
export const ticketUrl = (ticketId: string, origin: string): string => new URL(ticketPath(ticketId), origin).href;

/** Another ticket as the API names it: its number, and its id only when the agent may open it (`null`: not readable, ADR-0017). */
interface LinkedTicket {
  readonly number: string;
  readonly ticketId: string | null;
}

/** One link to another ticket in words: the i18n key that takes the `number`, and where it opens, absent for a ticket the agent cannot open. */
export interface TicketLinkMark {
  readonly key: string;
  readonly number: string;
  readonly to?: string;
}

const markOf = (key: string, link: LinkedTicket): TicketLinkMark => ({ key, number: link.number, ...(link.ticketId === null ? {} : { to: ticketPath(link.ticketId) }) });

/**
 * ADR-0095 section 5, ADR-0035 section 5: where a ticket came from («Seguimiento de», «Dividido desde», «Movido desde»; ADR-0114 §4: «Respuesta a», the ticket of an inactive product a
 * triage ticket answers) and, for a moved one, where it went («Movido a»).
 */
export function ticketLinkMarks(ticket: { readonly origin?: LinkedTicket & { readonly kind: TicketOriginLinkKind }; readonly movedTo?: LinkedTicket }): TicketLinkMark[] {
  return [
    ...(ticket.origin === undefined ? [] : [markOf(`tickets.links.origin.${ticket.origin.kind}`, ticket.origin)]),
    ...(ticket.movedTo === undefined ? [] : [markOf('tickets.links.movedTo', ticket.movedTo)]),
  ];
}

/** ADR-0095 sections 4 and 10: where a customer message was split to («Dividido a») and where a copied message came from («copiado de»). */
export function messageLinkMarks(message: { readonly splitTo?: LinkedTicket; readonly copiedFrom?: LinkedTicket & { readonly messageId: string | null } }): TicketLinkMark[] {
  return [
    ...(message.splitTo === undefined ? [] : [markOf('tickets.links.splitTo', message.splitTo)]),
    ...(message.copiedFrom === undefined ? [] : [markOf('tickets.links.copiedFrom', message.copiedFrom)]),
  ];
}
