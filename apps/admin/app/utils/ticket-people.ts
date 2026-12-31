import type { TicketListItem, TicketOriginCustomer } from '@tasuke/sdk';
import { UNKNOWN, cellText } from './directory';
import type { Lookup } from './directory';

type Translate = (key: string) => string;

/**
 * Who a ticket is about: its contact or, on an internal request (ADR-0147), the customer of the ticket it came from, since its contact is the agent who opened it.
 * `contactId` is `null` when the agent may not open the page of that customer, and for «Persona eliminada» (ADR-0191 §4): every erased ticket has the same contact, so a link by its id
 * would lead to the tickets of others. Shared by the row, the card and the header.
 */
export function ticketCustomer(ticket: Pick<TicketListItem, 'contact' | 'originCustomer' | 'erasedAt'>, t: Translate): TicketOriginCustomer {
  if (ticket.erasedAt !== undefined) return { contactId: null, companyId: null, displayName: t('tickets.erased.person') };
  return ticket.originCustomer ?? ticket.contact;
}

/** What a ticket is called: its subject or, without one, the start of its message; «Datos eliminados» when its personal data was erased. */
export function ticketTitle(ticket: Pick<TicketListItem, 'subject' | 'excerpt' | 'erasedAt'>, t: Translate): string {
  return ticket.erasedAt === undefined ? (ticket.subject ?? ticket.excerpt) : t('tickets.erased.title');
}

/** The company of a ticket's customer by name, a dash for one the directory cannot name, `undefined` for a customer without company. Shared by the row and the card. */
export function ticketCompany(item: Pick<TicketListItem, 'contact' | 'originCustomer'>, lookup: Lookup): string | undefined {
  const { companyId } = item.originCustomer ?? item.contact;
  return companyId == null ? undefined : cellText(companyId, lookup.companyName(companyId));
}

/** The tags of the customer's company (ADR-0091 §4). None beside the customer of an internal request: the ticket's are of the company of the agent who opened it (ADR-0147 §4). */
export function ticketCompanyTagIds(item: Pick<TicketListItem, 'companyTagIds' | 'originCustomer'>): readonly string[] {
  return item.originCustomer === undefined ? item.companyTagIds : [];
}

/** Nobody, somebody the directory cannot name, or somebody (marked when no longer active). Shared by the row and the card. */
export function ticketAssignee(item: Pick<TicketListItem, 'assigneeId'>, lookup: Lookup, t: Translate): string {
  if (item.assigneeId == null) return t('inbox.row.unassigned');
  const found = lookup.agent(item.assigneeId);
  if (found === undefined) return UNKNOWN;
  return found.active ? found.displayName : `${found.displayName} ${t('inbox.row.inactive')}`;
}
