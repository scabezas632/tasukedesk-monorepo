import {
  getTicketConversationToolArgumentsSchema,
  getTicketConversationToolResultSchema,
  MCP_ATTACHMENT_FILES,
  MCP_ATTACHMENT_NAMES,
  MCP_CONVERSATION_MESSAGES,
  MCP_MESSAGE_TEXT_LENGTH,
  MCP_TEXT_CONTINUES_SUFFIX,
} from '@tasuke/contracts';
import type { GetTicketConversationToolArguments, GetTicketConversationToolResult } from '@tasuke/contracts';
import type { TicketConversationView } from '../../../ticketing/application/get-ticket-conversation.js';
import { TICKET_CONVERSATION_SCOPES } from '../../application/mcp-ticket-conversation.js';
import type { McpTicketConversation } from '../../application/mcp-ticket-conversation.js';
import type { McpCallContext, McpTool, McpToolOutcome } from '../protocol/mcp-tool.js';
import { panelLink } from './tool-output.js';

/**
 * ADR-0104 §5: one fixed text for every failure (a number nobody has, a ticket the agent may not read, a client or a product without the kinds): "not found", "not
 * allowed" and "not available" look identical, so the answer never tells which check failed nor whether the ticket or its product exist.
 */
export const GET_TICKET_CONVERSATION_UNAVAILABLE_TEXT = 'No conversation of a ticket with that number is available to you.';

/** The strict whitelist of ADR-0104 §5: each field named, nothing passed through. A cut text ends with the continuation mark. */
function resultOf(view: TicketConversationView, panelUrl: string | undefined): GetTicketConversationToolResult {
  return {
    number: view.number,
    messages: view.messages.map((message) => ({
      visibility: message.visibility,
      author: message.authorType,
      at: message.at.toISOString(),
      text: message.truncated ? `${message.text}${MCP_TEXT_CONTINUES_SUFFIX}` : message.text,
      truncated: message.truncated,
      attachments: [...message.attachmentNames],
      moreAttachments: message.moreAttachments,
      ...(message.files === undefined ? {} : { files: message.files.map((file) => ({ id: file.id, name: file.name, type: file.type, size: file.size })) }),
    })),
    earlierMessages: view.earlierMessages,
    url: panelLink(panelUrl, `/inbox/${encodeURIComponent(view.ticketId)}`, [], view.productId),
  };
}

/**
 * `get_ticket_conversation` (ADR-0104 §5): the public messages and the internal notes of a ticket by its exact number, in one timeline, as the agent who asks
 * reads them in the panel, each kind only with its two keys (and, through OAuth, its scope). Never escalation dialogue. Listed only for a caller who may
 * receive one of its kinds in one of their products.
 */
export function getTicketConversationTool(query: Pick<McpTicketConversation, 'execute' | 'listedFor'>): McpTool {
  return {
    name: 'get_ticket_conversation',
    title: 'Get the conversation of a ticket',
    description:
      `Reads the conversation of one support ticket by its exact number (for example IBU-1042) as the signed-in agent sees it in Tasuke Desk: up to the ${MCP_CONVERSATION_MESSAGES} most recent messages in chronological order, the customer's messages and the delivered replies (visibility PUBLIC) and the internal notes (visibility INTERNAL), only the kinds your organization and the ticket's product allow. Each message has its author kind (CONTACT, AGENT, AUTOMATION, INTEGRATION or IMPORTED; INTEGRATION is a note an integration such as Linear left), its time, its plain text (the customer's quoted history and signature removed, the customer's e-mail address replaced, cut at ${MCP_MESSAGE_TEXT_LENGTH} characters) and up to ${MCP_ATTACHMENT_NAMES} attachment names. When your organization also allows attachments for this client and the ticket's product, each message also lists its files (up to ${MCP_ATTACHMENT_FILES}) with their id, name, type and size: pass an id to get_attachment to read one. It also says how many earlier messages are not included and links to the ticket in the panel. It never returns the content of attachments (get_attachment does, only where allowed), e-mail addresses or escalation dialogue.`,
    input: getTicketConversationToolArgumentsSchema,
    output: getTicketConversationToolResultSchema,
    scopes: TICKET_CONVERSATION_SCOPES,
    listedFor: (ctx: McpCallContext) => query.listedFor({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes }),
    async call(args: unknown, ctx: McpCallContext): Promise<McpToolOutcome> {
      const { number } = args as GetTicketConversationToolArguments; // parsed with `input` by the server before the call
      const read = await query.execute({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes, number });
      if (read.isErr()) return { kind: 'refused', reason: 'not_found', text: GET_TICKET_CONVERSATION_UNAVAILABLE_TEXT };
      return { kind: 'ok', data: resultOf(read.unwrap(), ctx.panelUrl) };
    },
  };
}
