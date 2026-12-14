import type { TicketListItem, TicketOriginCustomer } from '@tasuke/sdk';
import { UNKNOWN, cellText } from './directory';
import type { Lookup } from './directory';

type Translate = (key: string) => string;

/**
 * Who a ticket is about: its contact or, on an internal request (ADR-0147), the customer of the ticket it came from, since its contact is the agent who opened it.
 * `contactId` is `null` when the agent may not open the page of that customer. Shared by the row, the card and the header.
 */
export function ticketCustomer(ticket: Pick<TicketListItem, 'contact' | 'originCustomer'>): TicketOriginCustomer {
  return ticket.originCustomer ?? ticket.contact;
}

/** The company of a ticket's customer by name, a dash for one the directory cannot name, `undefined` for a customer without company. Shared by the row and the card. */
export function ticketCompany(item: Pick<TicketListItem, 'contact' | 'originCustomer'>, lookup: Lookup): string | undefined {
  const { companyId } = ticketCustomer(item);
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
