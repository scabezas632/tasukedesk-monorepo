import {
  MCP_SEARCH_MAX_ROWS,
  MCP_TEXT_SEARCH_MAX_ROWS,
  MCP_TEXT_SEARCH_NOTICE,
  MCP_TICKET_DATA_SEARCH_FILTERS,
  MCP_TOOL_ROWS,
  searchTicketsToolArgumentsSchema,
  searchTicketsToolResultSchema,
  searchTicketsWithTicketDataToolArgumentsSchema,
} from '@tasuke/contracts';
import type { SearchTicketsToolResult, SearchTicketsWithTicketDataToolArguments } from '@tasuke/contracts';
import { MCP_TICKET_DATA_SCOPE } from '../../domain/mcp-oauth-clients.js';
import { isArgumentRefusal } from '../../application/search-ticket-facts.js';
import type { SearchTicketFacts, TicketSearchView } from '../../application/search-ticket-facts.js';
import { MCP_TOOL_INVALID_PAGE_TEXT, MCP_TOOL_UNAVAILABLE_TEXT } from '../protocol/mcp-tool.js';
import type { McpCallContext, McpTool, McpToolOutcome } from '../protocol/mcp-tool.js';
import { panelLink, ticketFactsOutput } from './tool-output.js';

/**
 * The link «ver todo en el panel» (ADR-0077 §2): the agent's list, or «Asignados a mí» with `assignedToMe`, with the filters the panel's address can carry
 * (`status`, `priority`, `breached`, the product and the ticket data filters). The number is not one of them (the panel's `q` is its text search box), nor is «SLA en
 * riesgo», which the address does not express: the panel then shows more rows, never other ones. Nor is the text (ADR-0104 §6): it is personal data, and an address
 * ends up in proxies and access logs (ADR-0082 §5 keeps it in the body of a request), so the link opens the list with the filters and the panel's own box searches.
 * Neither are the company nor the contact (ADR-0121 §6): the link is the same whether they name anyone or not, so it says nothing of who exists, and the
 * e-mail never reaches an address.
 */
function seeAllOf(args: SearchTicketsWithTicketDataToolArguments, view: TicketSearchView, panelUrl: string | undefined): string | null {
  const query: [string, string][] = [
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
  return panelLink(panelUrl, args.assignedToMe === true ? '/assigned' : '/inbox', query, view.productId);
}

/**
 * `search_tickets` (ADR-0077 §2): the agent's tickets with closed filters, as facts (§3), read as the agent who asks. ADR-0104 §6: the tag and custom field filters
 * are listed only to a caller who may receive the ticket data in one of their products, and a call that names one needs `mcp:ticket-data`.
 */
export function searchTicketsTool(query: Pick<SearchTicketFacts, 'execute' | 'listsTicketDataFor'>): McpTool {
  return {
    name: 'search_tickets',
    title: 'Search tickets',
    description:
      `Lists the support tickets the signed-in agent can see in Tasuke Desk, a page at a time: ${MCP_TOOL_ROWS} by default and up to ${MCP_SEARCH_MAX_ROWS} with limit (up to ${MCP_TEXT_SEARCH_MAX_ROWS} with text). When nextCursor is not null there are more: call again with the same arguments and that cursor to get the next page. By closed filters: product (its ticket prefix, such as IBU), status categories, assigned to me, exact ticket number, priorities, breached SLA, SLA at risk, company (its id or its exact name), the exact contact e-mail, to find the tickets of a customer you already know, and ranges of creation and of resolution (ISO 8601 instants with their offset); and by text: words searched in the ticket number, the working subject and the contact name and, only in the products where your organization and the product allow the conversation, in the public messages, most relevant first. A search by text is approximate and its answer says so; for exact totals use filters only, or count_tickets. Internal notes and escalations are never searched. Only when your organization and the product allow ticket data, and within one product, it also filters by exact tag names of the ticket or of its company and by custom field clauses, with the values list_ticket_fields lists. Each row has the product, working subject, contact name and company, status, priority, topic, assignee, SLA badge and a link to the panel, plus a link to see them all in the panel. It never returns messages, internal notes, e-mail addresses, phone numbers or attachments.`,
    input: searchTicketsWithTicketDataToolArgumentsSchema,
    output: searchTicketsToolResultSchema,
    narrowInput: searchTicketsToolArgumentsSchema,
    wideInputListedFor: (ctx: McpCallContext) => query.listsTicketDataFor({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes }),
    scopesFor: (args) => (MCP_TICKET_DATA_SEARCH_FILTERS.some((filter) => filter in args) ? [MCP_TICKET_DATA_SCOPE] : []),
    async call(args: unknown, ctx: McpCallContext): Promise<McpToolOutcome> {
      const filters = args as SearchTicketsWithTicketDataToolArguments; // parsed with `input` by the server before the call
      const searched = await query.execute({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes, filters });
      if (searched.isErr()) {
        // ADR-0128 §1-§2: a cursor or a range the query refused is the assistant's mistake; anything else the use case logged by its name.
        return isArgumentRefusal(searched.unwrapErr())
          ? { kind: 'refused', reason: 'invalid_arguments', text: MCP_TOOL_INVALID_PAGE_TEXT }
          : { kind: 'refused', reason: 'unavailable', text: MCP_TOOL_UNAVAILABLE_TEXT };
      }
      const view = searched.unwrap();
      const result: SearchTicketsToolResult = {
        tickets: view.tickets.map((row) => ticketFactsOutput(row, ctx.panelUrl)),
        url: seeAllOf(filters, view, ctx.panelUrl),
        nextCursor: view.nextCursor,
        ...(filters.text === undefined ? {} : { notice: MCP_TEXT_SEARCH_NOTICE }),
      };
      return { kind: 'ok', data: result };
    },
  };
}
