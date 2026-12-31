import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { TicketListItem } from './list-tickets.js';
import type { OriginCustomers } from './origin-customers.js';
import type { TicketListRow } from './ports/ticket-list.reader.js';
import type { TicketSlaReadout } from './ticket-sla-readout.js';

/** The rows of a page as the agent gets them: each with its SLA read now and, on an internal request, who it is about (without `originCustomers`, no row says so). */
export async function ticketListItemsOf(deps: { readonly sla: TicketSlaReadout; readonly originCustomers?: OriginCustomers | undefined }, actor: ActorRef, rows: readonly TicketListRow[]): Promise<TicketListItem[]> {
  const slaOf = await deps.sla.viewerFor(rows.flatMap((row) => (row.sla === null ? [] : [row.productId])));
  const customerOf = await deps.originCustomers?.viewerFor(actor, rows);
  return rows.map(({ sla, ...row }): TicketListItem => {
    const view = slaOf(row.productId, sla);
    const originCustomer = customerOf?.(row.id);
    return { ...row, ...(view === undefined ? {} : { sla: view }), ...(originCustomer === undefined ? {} : { originCustomer }) };
  });
}
