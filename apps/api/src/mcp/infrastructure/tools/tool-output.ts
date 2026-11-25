import type { EscalationFactsView, RelatedTicketFactsView } from '../../application/get-ticket-facts.js';
import type { TicketRowFactsView } from '../../application/search-ticket-facts.js';

/**
 * The panel's links of a tool's answer (ADR-0077 §2, as the Slack Home links them, ADR-0074 §2): a path of the panel's address of the organization with its
 * query, and the product it belongs to as `?product=<id>` so it does not open in whichever product the agent had in use. `null` without the panel's address.
 */
export function panelLink(panelUrl: string | undefined, path: string, query: readonly [string, string][] = [], productId?: string | null): string | null {
  if (panelUrl === undefined) return null;
  const params = new URLSearchParams([...query, ...(productId === undefined || productId === null ? [] : [['product', productId] as [string, string]])]);
  const search = params.toString();
  return `${panelUrl}${path}${search === '' ? '' : `?${search}`}`;
}

/** A ticket as the strict whitelist of ADR-0077 §3: each field named, nothing passed through. */
export function ticketFactsOutput(view: TicketRowFactsView, panelUrl: string | undefined) {
  return {
    number: view.number,
    product: view.productName,
    subject: view.subject,
    contact: { name: view.contactName, company: view.companyName },
    status: { name: view.statusName, category: view.statusCategory },
    priority: view.priority,
    topic: view.topicName,
    assignee: view.assigneeName,
    sla: view.sla === null ? null : { firstResponse: view.sla.firstResponse, resolution: view.sla.resolution },
    url: panelLink(panelUrl, `/inbox/${encodeURIComponent(view.ticketId)}`, [], view.productId),
  };
}

/** An escalation as the strict whitelist of ADR-0077 §3: each field named, nothing passed through. */
export function escalationFactsOutput(view: EscalationFactsView, panelUrl: string | undefined) {
  return {
    state: view.state,
    team: view.teamName,
    level: view.level,
    assignee: view.assigneeName,
    sla: view.sla === null ? null : { take: view.sla.take, resolve: view.sla.resolve },
    linkedTickets: view.linkedTickets,
    url: panelLink(panelUrl, `/escalations/${encodeURIComponent(view.escalationId)}`, [], view.productId),
  };
}

/** A related ticket as the strict whitelist of ADR-0104 §3: its number, status and its category, product and link, nothing passed through. */
export function relatedTicketFactsOutput(view: RelatedTicketFactsView, panelUrl: string | undefined) {
  return {
    number: view.number,
    product: view.productName,
    status: { name: view.statusName, category: view.statusCategory },
    url: panelLink(panelUrl, `/inbox/${encodeURIComponent(view.ticketId)}`, [], view.productId),
  };
}
