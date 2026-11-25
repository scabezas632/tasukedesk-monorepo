import { searchTicketsToolArgumentsSchema, searchTicketsToolResultSchema } from '@tasuke/contracts';
import type { SearchTicketsToolArguments, SearchTicketsToolResult } from '@tasuke/contracts';
import type { SearchTicketFacts, TicketSearchView } from '../../application/search-ticket-facts.js';
import { MCP_TOOL_UNAVAILABLE_TEXT } from '../protocol/mcp-tool.js';
import type { McpCallContext, McpTool, McpToolOutcome } from '../protocol/mcp-tool.js';
import { panelLink, ticketFactsOutput } from './tool-output.js';

/**
 * The link «ver todo en el panel» (ADR-0077 §2): the agent's list, or «Asignados a mí» with `assignedToMe`, with the filters the panel's address can carry
 * (`status`, `priority`, `breached` and the product). The number is not one of them (the panel's `q` is its text search box, and this tool has no text), nor
 * is «SLA en riesgo», which the address does not express: the panel then shows more rows, never other ones. Neither are the company nor the contact (ADR-0121
 * §6): the link is the same whether they name anyone or not, so it says nothing of who exists, and the e-mail never reaches an address.
 */
function seeAllOf(args: SearchTicketsToolArguments, view: TicketSearchView, panelUrl: string | undefined): string | null {
  const query: [string, string][] = [
    ...(args.statusCategories ?? []).map((category): [string, string] => ['status', category]),
    ...(args.priorities ?? []).map((priority): [string, string] => ['priority', priority]),
    ...(args.breached === true ? [['breached', 'true'] as [string, string]] : []),
  ];
  return panelLink(panelUrl, args.assignedToMe === true ? '/assigned' : '/inbox', query, view.productId);
}

/** `search_tickets` (ADR-0077 §2): the agent's tickets with closed filters, as facts (§3), read as the agent who asks. */
export function searchTicketsTool(query: Pick<SearchTicketFacts, 'execute'>): McpTool {
  return {
    name: 'search_tickets',
    title: 'Search tickets',
    description:
      'Lists up to 10 support tickets the signed-in agent can see in Tasuke Desk, filtered only by closed filters: product (its ticket prefix, such as IBU), status categories, assigned to me, exact ticket number, priorities, breached SLA, SLA at risk, company (its id or its exact name) and the exact contact e-mail, to find the tickets of a customer you already know. There is no text search and no partial match. Each row has the product, working subject, contact name and company, status, priority, topic, assignee, SLA badge and a link to the panel, plus a link to see them all in the panel. It never returns messages, internal notes, e-mail addresses, phone numbers or attachments.',
    input: searchTicketsToolArgumentsSchema,
    output: searchTicketsToolResultSchema,
    async call(args: unknown, ctx: McpCallContext): Promise<McpToolOutcome> {
      const filters = args as SearchTicketsToolArguments; // parsed with `input` by the server before the call
      const searched = await query.execute({ actor: ctx.actor, filters });
      if (searched.isErr()) return { kind: 'refused', reason: 'unavailable', text: MCP_TOOL_UNAVAILABLE_TEXT }; // the use case logged it by its name
      const view = searched.unwrap();
      const result: SearchTicketsToolResult = { tickets: view.tickets.map((row) => ticketFactsOutput(row, ctx.panelUrl)), url: seeAllOf(filters, view, ctx.panelUrl) };
      return { kind: 'ok', data: result };
    },
  };
}
