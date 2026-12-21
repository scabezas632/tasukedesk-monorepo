import { STATUS_CATEGORIES } from '../../../shared/kernel/status-category.js';
import type { EscalationFactsView, RelatedTicketFactsView } from '../../application/get-ticket-facts.js';
import type { SearchTicketsWithTicketDataToolArguments } from '@tasuke/contracts';
import type { TicketDataFilters, TicketRowFactsView } from '../../application/search-ticket-facts.js';

/** What the panel's address can carry of the filters of a tool call (`search_tickets` and `count_tickets` share them). */
export type ListLinkFilters = Pick<SearchTicketsWithTicketDataToolArguments, 'statusCategories' | 'priorities' | 'breached' | 'assignedToMe' | 'createdFrom' | 'createdTo' | 'solvedFrom' | 'solvedTo'>;
/** What the answer of a tool knows for the link: the product it was narrowed to and the ticket data filters as ids and clauses. */
export interface ListLinkView {
  readonly productId: string | null;
  readonly ticketData?: TicketDataFilters | undefined;
}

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

/**
 * The link «ver todo en el panel» (ADR-0077 §2, `search_tickets` and, ADR-0128 §3, `count_tickets`): the agent's list, or «Asignados a mí» with `assignedToMe`, with the filters the panel's address can carry
 * (`status`, `priority`, `breached`, the product and the ticket data filters). The number is not one of them (the panel's `q` is its text search box), nor is «SLA en
 * riesgo»: the panel then shows more rows, never other ones. Nor is the text (ADR-0104 §6): it is personal data, and an address
 * ends up in proxies and access logs (ADR-0082 §5 keeps it in the body of a request), so the link opens the list with the filters and the panel's own box searches.
 * Neither are the company nor the contact (ADR-0121 §6): the link is the same whether they name anyone or not, so it says nothing of who exists, and the
 * e-mail never reaches an address.
 * With no filter in its address the panel opens on the active tickets (ADR-0159 §2), while a call that names no status means every one: the link then names them all.
 */
export function seeAllOf(args: ListLinkFilters, view: ListLinkView, panelUrl: string | undefined): string | null {
  const filters: [string, string][] = [
    ...(args.statusCategories ?? []).map((category): [string, string] => ['status', category]),
    ...(args.priorities ?? []).map((priority): [string, string] => ['priority', priority]),
    ...(args.breached === true ? [['breached', 'true'] as [string, string]] : []),
    // ADR-0104 §6: the ticket data filters as the panel address takes them (`tag`, `companyTag`, `field`), by id and clause, never by name.
    ...(view.ticketData?.tagIds ?? []).map((tagId): [string, string] => ['tag', tagId]),
    ...(view.ticketData?.companyTagIds ?? []).map((tagId): [string, string] => ['companyTag', tagId]),
    ...(view.ticketData?.customFields ?? []).map((clause): [string, string] => ['field', clause]),
    // ADR-0128 §4: the date ranges, under the names the panel address takes (the API's own).
    ...(['createdFrom', 'createdTo', 'solvedFrom', 'solvedTo'] as const).flatMap((key): [string, string][] => (args[key] === undefined ? [] : [[key, args[key]]])),
  ];
  const query = filters.length > 0 ? filters : STATUS_CATEGORIES.map((category): [string, string] => ['status', category]);
  return panelLink(panelUrl, args.assignedToMe === true ? '/assigned' : '/inbox', query, view.productId);
}
