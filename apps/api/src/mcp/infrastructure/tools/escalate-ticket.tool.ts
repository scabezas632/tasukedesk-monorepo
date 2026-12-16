import { escalateTicketToolArgumentsSchema, escalateTicketToolResultSchema } from '@tasuke/contracts';
import type { EscalateTicketToolArguments, EscalateTicketToolResult } from '@tasuke/contracts';
import { ESCALATE_TICKET_SCOPES } from '../../application/mcp-escalate-ticket.js';
import type { McpEscalateTicket, McpEscalationView } from '../../application/mcp-escalate-ticket.js';
import type { McpCallContext, McpTool, McpToolOutcome } from '../protocol/mcp-tool.js';
import { actionRefusalOutcome } from './action-refusal.js';
import { panelLink } from './tool-output.js';

/** ADR-0156 §5: one fixed text for every refusal that is not a missing ticket, a team or a text: a key that is off, an agent outside the owner team, a ticket that takes no escalation. It names none of them. */
export const ESCALATE_TICKET_UNAVAILABLE_TEXT = 'This ticket cannot be escalated through this assistant.';

/** The fixed text of a team that is not one of the targets of `get_ticket_options`. */
export const ESCALATE_TICKET_TEAM_TEXT = 'The ticket was not escalated: the team is not one of the teams get_ticket_options offers for this ticket.';

/** The fixed text of a reason or a summary the panel would refuse. It repeats nothing the call carried. */
export const ESCALATE_TICKET_INVALID_TEXT = 'The ticket was not escalated: the reason or the summary is not valid.';

/** The strict whitelist of ADR-0156 §5: the number, the escalation, the team and the link; never the texts. */
function resultOf(view: McpEscalationView, panelUrl: string | undefined): EscalateTicketToolResult {
  return {
    ticket: view.number,
    escalationId: view.escalationId,
    team: { id: view.team.id, name: view.team.name },
    url: panelLink(panelUrl, `/inbox/${encodeURIComponent(view.ticketId)}`, [], view.productId),
  };
}

/**
 * `escalate_ticket` (ADR-0156 §5): the ticket escalated to a team of level 2 or more as the agent who asks, through `EscalateTicket`, only with the keys of «Derivar»
 * (the scope `mcp:escalate`, the client's and the product's). OAuth clients only: Slackbot never lists or runs it.
 */
export function escalateTicketTool(query: Pick<McpEscalateTicket, 'execute' | 'listedFor'>): McpTool {
  return {
    name: 'escalate_ticket',
    title: 'Escalate a ticket to another team',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    description:
      "Escalates one support ticket, by its exact number (for example IBU-1042), to a team of level 2 or more of its product, as the signed-in agent, only when your organization and the ticket's product allow it. Only a member of the team that owns the ticket can escalate it, and never a solved or closed ticket. The team must be one of the escalate teams that get_ticket_options returns for the ticket; the reason and the summary are read by that internal team, never by the customer. IMPORTANT: before calling this tool, show the agent the team, the reason and the summary and wait for their explicit approval; never escalate a ticket the agent has not approved. Calling it twice opens two escalations. It answers the ticket number, the id of the escalation, the team and the link to the ticket in the panel.",
    input: escalateTicketToolArgumentsSchema,
    output: escalateTicketToolResultSchema,
    scopes: ESCALATE_TICKET_SCOPES,
    listedFor: (ctx: McpCallContext) => query.listedFor({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes }),
    async call(args: unknown, ctx: McpCallContext): Promise<McpToolOutcome> {
      const { ticket, teamId, reason, summary } = args as EscalateTicketToolArguments; // parsed with `input` by the server before the call
      const escalated = await query.execute({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes, number: ticket, teamId, reason, summary });
      if (escalated.isOk()) return { kind: 'ok', data: resultOf(escalated.unwrap(), ctx.panelUrl) };
      const refusal = escalated.unwrapErr();
      if (refusal.kind === 'invalid_team') return { kind: 'refused', reason: 'invalid_arguments', text: ESCALATE_TICKET_TEAM_TEXT };
      if (refusal.kind === 'invalid') return { kind: 'refused', reason: 'invalid_arguments', text: ESCALATE_TICKET_INVALID_TEXT };
      return actionRefusalOutcome(refusal, ESCALATE_TICKET_UNAVAILABLE_TEXT);
    },
  };
}
