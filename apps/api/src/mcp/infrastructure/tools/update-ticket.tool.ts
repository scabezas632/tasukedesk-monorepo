import { updateTicketToolArgumentsSchema, updateTicketToolResultSchema } from '@tasuke/contracts';
import type { McpTicketChangeRefusal, UpdateTicketToolArguments, UpdateTicketToolResult } from '@tasuke/contracts';
import { UPDATE_TICKET_SCOPES } from '../../application/mcp-update-ticket.js';
import type { McpUpdateTicket, McpUpdateTicketView } from '../../application/mcp-update-ticket.js';
import type { McpCallContext, McpTool, McpToolOutcome, McpToolRefusalReason } from '../protocol/mcp-tool.js';
import { actionRefusalOutcome } from './action-refusal.js';
import { panelLink } from './tool-output.js';

/**
 * ADR-0156 §3: one fixed text for every refusal of the call that is not a missing ticket or the limit: a key that is off (the client's, the product's, the scope),
 * Slackbot. It names none of them, so the assistant never learns which check failed.
 */
export const UPDATE_TICKET_UNAVAILABLE_TEXT = 'This ticket cannot be changed through this assistant.';

/** ADR-0156 §3: the fixed text of each reason a change was refused, no detail: never a value, a name or the number. What was applied stays, and the agent sees it in the panel. */
export const UPDATE_TICKET_REFUSAL_TEXTS: Readonly<Record<McpTicketChangeRefusal, string>> = {
  closed_status: 'This assistant cannot move a ticket to a closed status. Use a status from get_ticket_options.',
  data_not_allowed: 'Tags and fields are not available through this assistant for this ticket.',
  not_found: 'The ticket or something the change refers to was not found.',
  not_allowed: 'The agent is not allowed to make this change on the ticket.',
  not_available: 'This value is not available for the ticket. Use the ids and keys from get_ticket_options.',
  blocked: 'The ticket cannot take this change now (for example it is closed, has open escalations or open dependencies, or the workflow asks for something first).',
  unavailable: 'This change could not be made. Try again later.',
};

/** The log reason of a call that applied nothing: a missing ticket, a value the call must change (a closed status, ticket data, an id that is not available), or a refusal with no detail. */
function toolReasonOf(reason: McpTicketChangeRefusal): McpToolRefusalReason {
  switch (reason) {
    case 'not_found':
      return 'not_found';
    case 'closed_status':
    case 'data_not_allowed':
    case 'not_available':
      return 'invalid_arguments';
    default:
      return 'unavailable';
  }
}

/** The strict whitelist of ADR-0156 §3: the number, the changes applied, the one refused with its closed reason and text, and the link; never a value the call carried. */
function resultOf(view: McpUpdateTicketView, panelUrl: string | undefined): UpdateTicketToolResult {
  return {
    ticket: view.number,
    applied: [...view.applied],
    refused: view.refused === null ? null : { change: view.refused.change, reason: view.refused.reason, message: UPDATE_TICKET_REFUSAL_TEXTS[view.refused.reason] },
    url: panelLink(panelUrl, `/inbox/${encodeURIComponent(view.ticketId)}`, [], view.productId),
  };
}

/**
 * `update_ticket` (ADR-0156 §3): the status (never a closed one), topic, assignee, priority, tags and fields of a ticket, as the agent who asks, through the use cases
 * of the panel and only with the keys of «Editar el ticket» (the scope `mcp:edit`, the client's and the product's). OAuth clients only: Slackbot never lists or runs it.
 * It acts, so it declares its own annotations; the change overwrites the earlier value (`destructiveHint`), the same call is harmless to repeat (`idempotentHint`) and
 * resolving can end in a notice or the customer's survey (`openWorldHint`).
 */
export function updateTicketTool(query: Pick<McpUpdateTicket, 'execute' | 'listedFor'>): McpTool {
  return {
    name: 'update_ticket',
    title: 'Update a ticket',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    description:
      "Changes one support ticket by its exact number (for example IBU-1042), as the signed-in agent, only when your organization and the ticket's product allow it: its status (never to a closed one), topic, assignee (null leaves it unassigned), priority, tags to add or remove and the values of custom fields (never files). Send only what must change, by the ids and keys that get_ticket_options returns for that ticket, never by name. IMPORTANT: before calling this tool, show the agent the changes you are about to make and wait for their explicit approval; never change a ticket the agent has not approved. Changes are applied in this order: priority, topic, assignee, tags, fields and the status last; it stops at the first change that is refused and says which were applied, and nothing is rolled back. The old values are overwritten, and moving a ticket to a solved status can notify the customer. It answers the ticket number, the changes applied, the change refused with the reason, and the link to the ticket in the panel.",
    input: updateTicketToolArgumentsSchema,
    output: updateTicketToolResultSchema,
    scopes: UPDATE_TICKET_SCOPES,
    listedFor: (ctx: McpCallContext) => query.listedFor({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes }),
    async call(args: unknown, ctx: McpCallContext): Promise<McpToolOutcome> {
      const { ticket, ...changes } = args as UpdateTicketToolArguments; // parsed with `input` by the server before the call
      const updated = await query.execute({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes, number: ticket, ...changes });
      if (updated.isErr()) return actionRefusalOutcome(updated.unwrapErr(), UPDATE_TICKET_UNAVAILABLE_TEXT);
      const view = updated.unwrap();
      // Nothing was applied: the call failed, so it answers as a refusal with its fixed text (`isError`), like `reply_to_ticket`; with something applied it answers the facts.
      if (view.refused !== null && view.applied.length === 0) return { kind: 'refused', reason: toolReasonOf(view.refused.reason), text: UPDATE_TICKET_REFUSAL_TEXTS[view.refused.reason] };
      return { kind: 'ok', data: resultOf(view, ctx.panelUrl) };
    },
  };
}
