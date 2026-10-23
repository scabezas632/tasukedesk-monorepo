/** What a link to a ticket may ask for: its escalations in view (the detail scrolls to them). */
export interface TicketPathOptions {
  readonly escalations?: boolean;
}

/** The path of a ticket in the panel: its detail in the inbox, by id alone (no filter of the inbox applies to it). The one place that writes it, for every link that opens a ticket. */
export const ticketPath = (ticketId: string, options: TicketPathOptions = {}): string => `/inbox/${encodeURIComponent(ticketId)}${options.escalations === true ? '#escalations' : ''}`;

/** The whole address of a ticket on the panel's `origin`, to paste anywhere (a chat, an e-mail, another browser): whoever opens it signs in first and lands on the ticket. */
export const ticketUrl = (ticketId: string, origin: string): string => new URL(ticketPath(ticketId), origin).href;
