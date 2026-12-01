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
import type { SearchTicketFacts } from '../../application/search-ticket-facts.js';
import { MCP_TOOL_INVALID_PAGE_TEXT, MCP_TOOL_UNAVAILABLE_TEXT } from '../protocol/mcp-tool.js';
import type { McpCallContext, McpTool, McpToolOutcome } from '../protocol/mcp-tool.js';
import { seeAllOf, ticketFactsOutput } from './tool-output.js';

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
