import { getTicketOptionsToolArgumentsSchema, getTicketOptionsToolResultSchema } from '@tasuke/contracts';
import type { GetTicketOptionsToolArguments, GetTicketOptionsToolResult } from '@tasuke/contracts';
import type { McpTicketOptions, McpTicketOptionsView } from '../../application/mcp-ticket-options.js';
import type { McpCallContext, McpTool, McpToolOutcome } from '../protocol/mcp-tool.js';
import { GET_TICKET_NOT_FOUND_TEXT } from './get-ticket.tool.js';
import { panelLink } from './tool-output.js';

/**
 * ADR-0156 §2: one fixed text for every refusal of the options that is not a missing ticket (Slackbot, a key of the client or of the product that is off): it names none
 * of them, so the assistant never learns which check failed.
 */
export const GET_TICKET_OPTIONS_UNAVAILABLE_TEXT = 'The options for changing this ticket are not available through this assistant.';

/** The strict whitelist of ADR-0156 §2: ids and names, never an e-mail or anything an agent or a customer wrote. */
function resultOf(view: McpTicketOptionsView, panelUrl: string | undefined): GetTicketOptionsToolResult {
  const choices = (list: readonly { readonly id: string; readonly name: string }[]) => list.map(({ id, name }) => ({ id, name }));
  return {
    ticket: view.number,
    edit:
      view.edit === null
        ? null
        : { statuses: choices(view.edit.statuses), topics: choices(view.edit.topics), priorities: choices(view.edit.priorities), assignees: choices(view.edit.assignees) },
    ticketData:
      view.ticketData === null
        ? null
        : {
            tags: choices(view.ticketData.tags),
            moreTags: view.ticketData.moreTags,
            fields: view.ticketData.fields.map((field) => ({
              key: field.key,
              label: field.label,
              type: field.type,
              options: field.options.map((option) => ({ value: option.value, label: option.label })),
              moreOptions: field.moreOptions,
            })),
          },
    escalate: view.escalate === null ? null : { teams: choices(view.escalate.teams) },
    url: panelLink(panelUrl, `/inbox/${encodeURIComponent(view.ticketId)}`, [], view.productId),
  };
}

/**
 * `get_ticket_options` (ADR-0156 §2): what `update_ticket` and `escalate_ticket` take for one ticket, as ids with names, only the groups the client and the product
 * allow. A read, so it needs only `mcp:tickets`, counts no unit of the limit and keeps the read-only annotations. Listed for a client with «Editar el ticket» or
 * «Derivar» when one of the agent's products has the same group on; OAuth clients only (Slackbot never lists or runs it).
 */
export function getTicketOptionsTool(query: Pick<McpTicketOptions, 'execute' | 'listedFor'>): McpTool {
  return {
    name: 'get_ticket_options',
    title: 'Get the valid options to change a ticket',
    description:
      'Lists, for one support ticket by its exact number (for example IBU-1042), the ids and names that update_ticket and escalate_ticket accept: the statuses the ticket can move to from where it is (never a closed one), the active topics, the priorities, the agents who can be assigned (names only), and, only when your organization and the product allow ticket data, the active tags and the custom fields you can set (never file fields), and the teams the ticket can be escalated to. Call it before changing a ticket and use the ids it returns, never names. It changes nothing.',
    input: getTicketOptionsToolArgumentsSchema,
    output: getTicketOptionsToolResultSchema,
    listedFor: (ctx: McpCallContext) => query.listedFor({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes }),
    async call(args: unknown, ctx: McpCallContext): Promise<McpToolOutcome> {
      const { ticket } = args as GetTicketOptionsToolArguments; // parsed with `input` by the server before the call
      const read = await query.execute({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes, number: ticket });
      if (read.isErr()) {
        return read.unwrapErr().kind === 'not_found'
          ? { kind: 'refused', reason: 'not_found', text: GET_TICKET_NOT_FOUND_TEXT }
          : { kind: 'refused', reason: 'unavailable', text: GET_TICKET_OPTIONS_UNAVAILABLE_TEXT };
      }
      return { kind: 'ok', data: resultOf(read.unwrap(), ctx.panelUrl) };
    },
  };
}
