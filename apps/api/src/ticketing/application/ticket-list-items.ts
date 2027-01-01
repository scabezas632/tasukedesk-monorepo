import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { frozenMarkOf, isWithheldFrom } from '../../shared/kernel/frozen-data.js';
import { shownRow } from './frozen-ticket.js';
import type { TicketListItem } from './list-tickets.js';
import type { OriginCustomers } from './origin-customers.js';
import type { TicketListRow } from './ports/ticket-list.reader.js';
import type { TicketSlaReadout } from './ticket-sla-readout.js';

/**
 * The rows of a page as the agent gets them: each with its SLA read now and, on an internal request, who it is about (without `originCustomers`, no row says so). Of one whose data
 * are frozen, its figures alone (ADR-0191 §5).
 */
export async function ticketListItemsOf(deps: { readonly sla: TicketSlaReadout; readonly originCustomers?: OriginCustomers | undefined }, actor: ActorRef, rows: readonly TicketListRow[]): Promise<TicketListItem[]> {
  const slaOf = await deps.sla.viewerFor(rows.flatMap((row) => (row.sla === null ? [] : [row.productId])));
  const customerOf = await deps.originCustomers?.viewerFor(actor, rows);
  return rows.map((stored): TicketListItem => {
    const { sla, ...row } = shownRow(actor, stored);
    const view = slaOf(row.productId, sla);
    const originCustomer = isWithheldFrom(actor, stored) ? undefined : customerOf?.(row.id);
    return { ...row, ...frozenMarkOf(actor, stored), ...(view === undefined ? {} : { sla: view }), ...(originCustomer === undefined ? {} : { originCustomer }) };
  });
}
