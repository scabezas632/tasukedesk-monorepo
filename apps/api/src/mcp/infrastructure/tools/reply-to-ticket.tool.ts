import { replyToTicketToolArgumentsSchema, replyToTicketToolResultSchema } from '@tasuke/contracts';
import type { ReplyToTicketToolArguments, ReplyToTicketToolResult } from '@tasuke/contracts';
import { MCP_REPLY_MINIMUM_UNDO_WINDOW_SECONDS, REPLY_TO_TICKET_SCOPES } from '../../application/mcp-reply-to-ticket.js';
import type { McpReplyRefusal, McpReplyToTicket, McpReplyView } from '../../application/mcp-reply-to-ticket.js';
import type { McpCallContext, McpTool, McpToolOutcome } from '../protocol/mcp-tool.js';
import { GET_TICKET_NOT_FOUND_TEXT } from './get-ticket.tool.js';
import { panelLink } from './tool-output.js';

/**
 * ADR-0153 §1: one fixed text for every refusal of a reply that is not a missing ticket or a bad text: a key that is off (the client's, the product's, the scope), an
 * agent who may not reply on the ticket, a ticket that takes no reply. It names none of them, so the assistant never learns which check failed.
 */
export const REPLY_TO_TICKET_UNAVAILABLE_TEXT = 'A reply to this ticket cannot be sent through this assistant.';

/** The fixed text of `invalid_arguments`: the text carries a file or an image, or is not the Markdown the panel accepts. It repeats nothing the call carried. */
export const REPLY_TO_TICKET_INVALID_TEXT = 'The reply was not sent: the text must be Markdown without images or attachments.';

/** ADR-0153 §7: when to retry, in whole minutes (at least 1), from the seconds the limiter says. Nothing else about the window or the count. */
export const replyRateLimitedText = (retryAfterSeconds: number): string => {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `You have reached the limit of replies per hour for your account. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
};

function refusalOf(refusal: McpReplyRefusal): McpToolOutcome {
  switch (refusal.kind) {
    case 'not_found':
      return { kind: 'refused', reason: 'not_found', text: GET_TICKET_NOT_FOUND_TEXT };
    case 'invalid':
      return { kind: 'refused', reason: 'invalid_arguments', text: REPLY_TO_TICKET_INVALID_TEXT };
    case 'rate_limited':
      return { kind: 'refused', reason: 'rate_limited', text: replyRateLimitedText(refusal.retryAfterSeconds) };
    case 'unavailable':
      return { kind: 'refused', reason: 'unavailable', text: REPLY_TO_TICKET_UNAVAILABLE_TEXT };
  }
}

/** The strict whitelist of ADR-0153 §1: the facts of the reply, never its text, the customer or the signature. */
function resultOf(view: McpReplyView, panelUrl: string | undefined): ReplyToTicketToolResult {
  return {
    ticket: view.number,
    messageId: view.messageId,
    sendAt: view.sendAt.toISOString(),
    url: panelLink(panelUrl, `/inbox/${encodeURIComponent(view.ticketId)}`, [], view.productId),
  };
}

/**
 * `reply_to_ticket` (ADR-0153 §1): a reply to the customer of a ticket, written as the agent who asks through `ReplyToCustomer`, only with its keys (the scope
 * `mcp:reply`, the client's and the product's). OAuth clients only: Slackbot never lists or runs it. The one tool that acts, so it declares its own annotations.
 */
export function replyToTicketTool(query: Pick<McpReplyToTicket, 'execute' | 'listedFor'>): McpTool {
  return {
    name: 'reply_to_ticket',
    title: 'Reply to a ticket',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    description:
      `Replies to the customer of one support ticket by its exact number (for example IBU-1042), as the signed-in agent and with their signature, only when your organization and the ticket's product allow it. The text is Markdown (bold, italic, lists, links); it never carries images or attachments, and nothing else of the ticket changes. IMPORTANT: before calling this tool, show the agent the full text of the reply and wait for their explicit approval; never send a reply the agent has not approved. The reply reaches the customer ${MCP_REPLY_MINIMUM_UNDO_WINDOW_SECONDS} seconds after the call, and the agent can undo it in the panel during that time. It answers the ticket number, the id of the reply, when it leaves and the link to the ticket in the panel.`,
    input: replyToTicketToolArgumentsSchema,
    output: replyToTicketToolResultSchema,
    scopes: REPLY_TO_TICKET_SCOPES,
    listedFor: (ctx: McpCallContext) => query.listedFor({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes }),
    async call(args: unknown, ctx: McpCallContext): Promise<McpToolOutcome> {
      const { ticket, body } = args as ReplyToTicketToolArguments; // parsed with `input` by the server before the call
      const sent = await query.execute({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes, number: ticket, body });
      if (sent.isErr()) return refusalOf(sent.unwrapErr());
      return { kind: 'ok', data: resultOf(sent.unwrap(), ctx.panelUrl) };
    },
  };
}
