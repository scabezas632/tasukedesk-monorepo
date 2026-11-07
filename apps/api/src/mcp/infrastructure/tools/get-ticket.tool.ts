import { getTicketToolArgumentsSchema, getTicketToolResultSchema } from '@tasuke/contracts';
import type { GetTicketToolArguments, GetTicketToolResult } from '@tasuke/contracts';
import type { GetTicketFacts, TicketFactsView } from '../../application/get-ticket-facts.js';
import type { McpCallContext, McpTool, McpToolOutcome } from '../protocol/mcp-tool.js';

/** ADR-0077 §2: one text for a ticket that does not exist and for one the agent may not see, so the answer reveals nothing. */
export const GET_TICKET_NOT_FOUND_TEXT = 'No ticket with that number is visible to you.';

/** The panel's link of a path in the ticket's product (ADR-0074 §2, as the Slack Home links it); `null` without the panel's address. */
const linkOf = (panelUrl: string | undefined, path: string, productId: string): string | null =>
  panelUrl === undefined ? null : `${panelUrl}${path}?product=${encodeURIComponent(productId)}`;

/** The strict whitelist of ADR-0077 §3: each field named, nothing passed through. */
function resultOf(view: TicketFactsView, panelUrl: string | undefined): GetTicketToolResult {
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
    url: linkOf(panelUrl, `/inbox/${encodeURIComponent(view.ticketId)}`, view.productId),
    escalations: view.escalations.map((escalation) => ({
      state: escalation.state,
      team: escalation.teamName,
      level: escalation.level,
      assignee: escalation.assigneeName,
      sla: escalation.sla === null ? null : { take: escalation.sla.take, resolve: escalation.sla.resolve },
      linkedTickets: escalation.linkedTickets,
      url: linkOf(panelUrl, `/escalations/${encodeURIComponent(escalation.escalationId)}`, view.productId),
    })),
  };
}

/** `get_ticket` (ADR-0077 §2): a ticket by its exact number and its escalations, as facts (§3), read as the agent who asks. */
export function getTicketTool(query: Pick<GetTicketFacts, 'execute'>): McpTool {
  return {
    name: 'get_ticket',
    title: 'Get a ticket',
    description:
      'Reads one support ticket by its exact number (for example IBU-1042) as the signed-in agent sees it in Tasuke Desk: product, working subject, contact name and company, status, priority, topic, assignee, SLA badge, its escalations and a link to the panel. It never returns messages, internal notes, e-mail addresses, phone numbers or attachments.',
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
