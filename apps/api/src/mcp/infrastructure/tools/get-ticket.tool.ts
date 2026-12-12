import { getTicketToolArgumentsSchema, getTicketToolResultSchema, MCP_TICKET_DATA_FIELDS, MCP_TICKET_DATA_TAGS, MCP_TOOL_ROWS } from '@tasuke/contracts';
import type { GetTicketToolArguments, GetTicketToolResult } from '@tasuke/contracts';
import type { GetTicketFacts, TicketFactsView } from '../../application/get-ticket-facts.js';
import type { McpCallContext, McpTool, McpToolOutcome } from '../protocol/mcp-tool.js';
import { escalationFactsOutput, relatedTicketFactsOutput, ticketFactsOutput } from './tool-output.js';

/** ADR-0077 §2: one text for a ticket that does not exist and for one the agent may not see, so the answer reveals nothing. */
export const GET_TICKET_NOT_FOUND_TEXT = 'No ticket with that number is visible to you.';

/** The strict whitelist of ADR-0077 §3 and ADR-0104 §5: each field named, nothing passed through. */
function resultOf(view: TicketFactsView, panelUrl: string | undefined): GetTicketToolResult {
  const data = view.ticketData;
  return {
    ...ticketFactsOutput(view, panelUrl),
    escalations: view.escalations.map((escalation) => escalationFactsOutput(escalation, panelUrl)),
    related: view.related.map((related) => relatedTicketFactsOutput(related, panelUrl)),
    moreRelated: view.moreRelated,
    ...(data === undefined
      ? {}
      : {
          ticketData: {
            tags: [...data.tags],
            moreTags: data.moreTags,
            companyTags: [...data.companyTags],
            moreCompanyTags: data.moreCompanyTags,
            fields: data.fields.map((field) => ({
              key: field.key,
              label: field.label,
              type: field.type,
              value: field.value,
              truncated: field.truncated,
              ...(field.files === undefined ? {} : { files: field.files.map((file) => ({ name: file.name, contentType: file.contentType, size: file.size })), moreFiles: field.moreFiles ?? 0 }),
            })),
            moreFields: data.moreFields,
          },
        }),
  };
}

/**
 * `get_ticket` (ADR-0077 §2): a ticket by its exact number, its escalations and its related tickets (ADR-0104 §3), as facts (§3), read as the agent who asks, and
 * its ticket data when the client, the product and (through OAuth) `mcp:ticket-data` allow it (ADR-0104 §5). It needs no scope besides `mcp:tickets`.
 */
export function getTicketTool(query: Pick<GetTicketFacts, 'execute'>): McpTool {
  return {
    name: 'get_ticket',
    title: 'Get a ticket',
    description:
      `Reads one support ticket by its exact number (for example IBU-1042) as the signed-in agent sees it in Tasuke Desk: product, working subject, contact name and company, status, priority, topic, assignee, SLA badge, its escalations, up to ${MCP_TOOL_ROWS} related tickets it may read (number, status and product, and whether there may be more) and a link to the panel. Only when your organization and the ticket's product allow ticket data, it also returns ticketData: up to ${MCP_TICKET_DATA_TAGS} tags of the ticket and ${MCP_TICKET_DATA_TAGS} of its company, and up to ${MCP_TICKET_DATA_FIELDS} custom field values shared with integrations (key, label, type and the value as text); the keys and values serve as exact filters of search_tickets, except a value marked truncated, which was cut and matches nothing. A file custom field's value is how many files it holds; only when your organization also allows the public messages of the product, it adds the files' names, types and sizes (never their content or a download link). It never returns messages, internal notes, e-mail addresses, phone numbers or attachments.`,
    input: getTicketToolArgumentsSchema,
    output: getTicketToolResultSchema,
    async call(args: unknown, ctx: McpCallContext): Promise<McpToolOutcome> {
      const { number } = args as GetTicketToolArguments; // parsed with `input` by the server before the call
      const read = await query.execute({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes, number });
      if (read.isErr()) return { kind: 'refused', reason: 'not_found', text: GET_TICKET_NOT_FOUND_TEXT };
      return { kind: 'ok', data: resultOf(read.unwrap(), ctx.panelUrl) };
    },
  };
}
