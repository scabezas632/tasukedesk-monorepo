import { getTicketToolArgumentsSchema, getTicketToolResultSchema, MCP_TOOL_ROWS } from '@tasuke/contracts';
import type { GetTicketToolArguments, GetTicketToolResult } from '@tasuke/contracts';
import type { GetTicketFacts, TicketFactsView } from '../../application/get-ticket-facts.js';
import type { McpCallContext, McpTool, McpToolOutcome } from '../protocol/mcp-tool.js';
import { escalationFactsOutput, relatedTicketFactsOutput, ticketFactsOutput } from './tool-output.js';

/** ADR-0077 §2: one text for a ticket that does not exist and for one the agent may not see, so the answer reveals nothing. */
export const GET_TICKET_NOT_FOUND_TEXT = 'No ticket with that number is visible to you.';

/** The strict whitelist of ADR-0077 §3: each field named, nothing passed through. */
function resultOf(view: TicketFactsView, panelUrl: string | undefined): GetTicketToolResult {
  return {
    ...ticketFactsOutput(view, panelUrl),
    escalations: view.escalations.map((escalation) => escalationFactsOutput(escalation, panelUrl)),
    related: view.related.map((related) => relatedTicketFactsOutput(related, panelUrl)),
    moreRelated: view.moreRelated,
  };
}

/** `get_ticket` (ADR-0077 §2): a ticket by its exact number, its escalations and its related tickets (ADR-0104 §3), as facts (§3), read as the agent who asks. */
export function getTicketTool(query: Pick<GetTicketFacts, 'execute'>): McpTool {
  return {
    name: 'get_ticket',
    title: 'Get a ticket',
    description:
      `Reads one support ticket by its exact number (for example IBU-1042) as the signed-in agent sees it in Tasuke Desk: product, working subject, contact name and company, status, priority, topic, assignee, SLA badge, its escalations, up to ${MCP_TOOL_ROWS} related tickets it may read (number, status and product, and whether there may be more) and a link to the panel. It never returns messages, internal notes, e-mail addresses, phone numbers or attachments.`,
    input: getTicketToolArgumentsSchema,
    output: getTicketToolResultSchema,
    async call(args: unknown, ctx: McpCallContext): Promise<McpToolOutcome> {
      const { number } = args as GetTicketToolArguments; // parsed with `input` by the server before the call
      const read = await query.execute({ actor: ctx.actor, number });
      if (read.isErr()) return { kind: 'refused', reason: 'not_found', text: GET_TICKET_NOT_FOUND_TEXT };
      return { kind: 'ok', data: resultOf(read.unwrap(), ctx.panelUrl) };
    },
  };
}
