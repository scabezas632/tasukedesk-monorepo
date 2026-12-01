import {
  countTicketsToolResultSchema,
  countTicketsToolArgumentsSchema,
  countTicketsWithTicketDataToolArgumentsSchema,
  MCP_COUNT_GROUPS,
  MCP_TICKET_COUNT_CAP,
  MCP_TICKET_DATA_SEARCH_FILTERS,
} from '@tasuke/contracts';
import type { CountTicketsToolResult, CountTicketsWithTicketDataToolArguments } from '@tasuke/contracts';
import { MCP_TICKET_DATA_SCOPE } from '../../domain/mcp-oauth-clients.js';
import type { CountTicketFacts } from '../../application/count-ticket-facts.js';
import { isArgumentRefusal } from '../../application/search-ticket-facts.js';
import { MCP_TOOL_UNAVAILABLE_TEXT } from '../protocol/mcp-tool.js';
import type { McpCallContext, McpTool, McpToolOutcome } from '../protocol/mcp-tool.js';
import { seeAllOf } from './tool-output.js';

/**
 * ADR-0128 §3, §4: the text of `invalid_arguments` for a count: arguments the schema let through that the query refused (a range that ends at or before its start, a
 * period group without the whole range of its own date or with more periods than an answer holds). Fixed: it repeats no value the call carried.
 */
export const MCP_TOOL_INVALID_COUNT_TEXT =
  'The date ranges or the group do not fit this count. A period group (createdWeek, createdMonth, solvedWeek, solvedMonth) needs both ends of its own date (createdFrom and createdTo, or solvedFrom and solvedTo) and at most 53 weeks or 24 months, and each range must end after it starts.';

/**
 * `count_tickets` (ADR-0128 §3): exact counts of the agent's tickets, with the closed filters of `search_tickets` and an optional group, read as the agent who asks. Scope
 * `mcp:tickets` alone, as `search_tickets`: a count says less than the rows that tool already returns. ADR-0104 §6: the tag and custom field filters are listed only to a
 * caller who may receive the ticket data in one of their products, and a call that names one needs `mcp:ticket-data`, exactly as in `search_tickets`.
 */
export function countTicketsTool(query: Pick<CountTicketFacts, 'execute' | 'listsTicketDataFor'>): McpTool {
  return {
    name: 'count_tickets',
    title: 'Count tickets',
    description:
      `Counts the support tickets the signed-in agent can see in Tasuke Desk, exactly and in one call, instead of counting the rows of a search: use it for questions such as how many tickets are open, how they split by priority or topic, or how many arrived each week. It counts only inside what the agent can see, and each count (the total and every group) stops at ${MCP_TICKET_COUNT_CAP}: a count with capped true means ${MCP_TICKET_COUNT_CAP} or more. Filters are the closed ones of search_tickets: product (its ticket prefix, such as IBU), status categories, assigned to me, priorities, breached SLA, SLA at risk, company (its id or its exact name), the exact contact e-mail, and ranges of creation (createdFrom, createdTo) and of resolution (solvedFrom, solvedTo; the last entry into a solved status), as ISO 8601 instants with their offset, from included and to excluded. There is no text search and no ticket number here: a text search is approximate, so use search_tickets for it. Only when your organization and the product allow ticket data, and within one product, it also filters by exact tag names of the ticket or of its company and by custom field clauses, with the values list_ticket_fields lists. With groupBy it answers one count per group with a readable label: ${MCP_COUNT_GROUPS.join(', ')}. A status or a topic also names its product, since names repeat between products; a ticket without a topic or an assignee is a group with a null label. A period group (createdWeek, createdMonth by creation date; solvedWeek, solvedMonth by the last entry into a solved status) needs both ends of that same date (createdFrom and createdTo, or solvedFrom and solvedTo) and at most 53 weeks or 24 months: weeks start on Monday, every period of the range appears with its start instant, empty ones with 0, and the periods are cut in the signed-in agent's time zone (UTC when they have none), which the answer names in timeZone. It also links to see the tickets in the panel. It never returns ticket content, e-mail addresses, phone numbers or attachments.`,
    input: countTicketsWithTicketDataToolArgumentsSchema,
    output: countTicketsToolResultSchema,
    narrowInput: countTicketsToolArgumentsSchema,
    wideInputListedFor: (ctx: McpCallContext) => query.listsTicketDataFor({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes }),
    scopesFor: (args) => (MCP_TICKET_DATA_SEARCH_FILTERS.some((filter) => filter in args) ? [MCP_TICKET_DATA_SCOPE] : []),
    async call(args: unknown, ctx: McpCallContext): Promise<McpToolOutcome> {
      const filters = args as CountTicketsWithTicketDataToolArguments; // parsed with `input` by the server before the call
      const counted = await query.execute({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes, filters });
      if (counted.isErr()) {
        // ADR-0128 §3, §4: a range or a period the query refused is the assistant's mistake; anything else the use case logged by its name.
        return isArgumentRefusal(counted.unwrapErr())
          ? { kind: 'refused', reason: 'invalid_arguments', text: MCP_TOOL_INVALID_COUNT_TEXT }
          : { kind: 'refused', reason: 'unavailable', text: MCP_TOOL_UNAVAILABLE_TEXT };
      }
      const view = counted.unwrap();
      const result: CountTicketsToolResult = {
        total: view.total,
        ...(view.groups === undefined
          ? {}
          : {
              groups: view.groups.map((group) => ({
                label: group.label,
                ...(group.product === undefined ? {} : { product: group.product }),
                ...(group.start === undefined ? {} : { start: group.start.toISOString() }),
                count: group.count,
                capped: group.capped,
              })),
            }),
        timeZone: view.timeZone,
        url: seeAllOf(filters, view, ctx.panelUrl),
      };
      return { kind: 'ok', data: result };
    },
  };
}
