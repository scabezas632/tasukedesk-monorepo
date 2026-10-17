import type { TicketListItem } from '@tasuke/sdk';
import { UNKNOWN, cellText } from './directory';
import type { Lookup } from './directory';

type Translate = (key: string) => string;

/** The company of a ticket's customer by name, a dash for one the directory cannot name, `undefined` for a customer without company. Shared by the row and the card. */
export function ticketCompany(item: Pick<TicketListItem, 'contact'>, lookup: Lookup): string | undefined {
  const companyId = item.contact.companyId;
  return companyId == null ? undefined : cellText(companyId, lookup.companyName(companyId));
}

/** Nobody, somebody the directory cannot name, or somebody (marked when no longer active). Shared by the row and the card. */
export function ticketAssignee(item: Pick<TicketListItem, 'assigneeId'>, lookup: Lookup, t: Translate): string {
  if (item.assigneeId == null) return t('inbox.row.unassigned');
  const found = lookup.agent(item.assigneeId);
  if (found === undefined) return UNKNOWN;
  return found.active ? found.displayName : `${found.displayName} ${t('inbox.row.inactive')}`;
}
