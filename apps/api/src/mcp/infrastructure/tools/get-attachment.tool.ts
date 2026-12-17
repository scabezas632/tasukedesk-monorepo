import { getAttachmentToolArgumentsSchema, getAttachmentToolResultSchema } from '@tasuke/contracts';
import type { GetAttachmentToolArguments, GetAttachmentToolResult } from '@tasuke/contracts';
import { GET_ATTACHMENT_SCOPES } from '../../application/mcp-get-attachment.js';
import type { McpAttachmentDelivery, McpGetAttachment } from '../../application/mcp-get-attachment.js';
import { MCP_INLINE_IMAGE_MAX_BYTES, MCP_TEXT_PAGE_CHARS } from '../../domain/mcp-attachment-delivery.js';
import { MCP_READ_ONLY_ANNOTATIONS, type McpCallContext, type McpTool, type McpToolOutcome } from '../protocol/mcp-tool.js';

/**
 * ADR-0157 §2: one fixed text for every failure of the keys (a number nobody has, a ticket the agent may not read, a file that is not in a message the client may
 * read, a key of the client, the product or the token that is off): "not found" and "not allowed" look identical, so the answer never tells which check failed.
 */
export const GET_ATTACHMENT_NOT_FOUND_TEXT = 'No attachment with that id is available to you on a ticket with that number.';

/** ADR-0157 §2: the antivirus still holds the file; the agent sees the same in the panel, so it may be told. */
export const GET_ATTACHMENT_NOT_AVAILABLE_TEXT = 'This attachment is not available yet: it is waiting for the antivirus scan. Try again in a few minutes.';

/** ADR-0157 §2: the retention policy removed (or is removing) the file; the agent sees the same in the panel. */
export const GET_ATTACHMENT_EXPIRED_TEXT = 'This attachment has expired under the retention policy and can no longer be read.';

/** ADR-0157 §3: an `offset` on a file that is not text, or past the end of the text. Fixed: it repeats no value the call carried. */
export const GET_ATTACHMENT_INVALID_OFFSET_TEXT = 'The offset does not fit this attachment: it only applies to text files and must be before the end of the text. Leave it out to read from the start.';

/** The strict whitelist of ADR-0157 §3: each field named. The image is not here: it goes as a content block. */
function resultOf(delivery: McpAttachmentDelivery): GetAttachmentToolResult {
  return {
    name: delivery.name,
    type: delivery.type,
    size: delivery.size,
    ...(delivery.download === undefined ? {} : { download: { url: delivery.download.url, expiresAt: delivery.download.expiresAt.toISOString() } }),
    ...(delivery.text === undefined ? {} : { text: { content: delivery.text.content, offset: delivery.text.offset, ...(delivery.text.nextOffset === undefined ? {} : { nextOffset: delivery.text.nextOffset }) } }),
  };
}

/**
 * `get_attachment` (ADR-0157 §3): one file of a message the client may already read, by the id `get_ticket_conversation` lists. Read-only toward the customer and
 * the ticket (it only records, in the history, that the file was obtained). Needs `mcp:attachments` besides `mcp:tickets` (the scope of the message's kind is
 * checked by the call). Listed only for an OAuth client that may receive the attachments in one of the agent's products.
 */
export function getAttachmentTool(query: Pick<McpGetAttachment, 'execute' | 'listedFor'>): McpTool {
  return {
    name: 'get_attachment',
    title: 'Get an attachment of a ticket',
    description:
      `Gets one file attached to a message of a support ticket, by the ticket's exact number (for example IBU-1042) and the file id that get_ticket_conversation lists, only where your organization allows attachments for this client and the ticket's product, and only for messages you may already read. It always returns the file's name, type and size and, on the first call, a download link that works once and expires in a few minutes: download it with curl to the machine you work on to process any file (video, PDF, Office documents). Text files (TXT, CSV, LOG, EML) also come inside the answer, in pages of up to ${MCP_TEXT_PAGE_CHARS} characters with the customer's e-mail address replaced: pass the nextOffset of one page as offset to read the next. PNG, JPEG, GIF and WebP images up to ${MCP_INLINE_IMAGE_MAX_BYTES / (1024 * 1024)} MiB also come as an image you can see. Images, PDFs, documents and videos may contain personal data of the customer that cannot be hidden. Each first call is recorded in the ticket's history.`,
    input: getAttachmentToolArgumentsSchema,
    output: getAttachmentToolResultSchema,
    scopes: GET_ATTACHMENT_SCOPES,
    // It only reads, but each first call issues a new link and records a history fact, so a repeat is not a no-op.
    annotations: { ...MCP_READ_ONLY_ANNOTATIONS, idempotentHint: false },
    listedFor: (ctx: McpCallContext) => query.listedFor({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes }),
    async call(args: unknown, ctx: McpCallContext): Promise<McpToolOutcome> {
      const { ticket, attachmentId, offset } = args as GetAttachmentToolArguments; // parsed with `input` by the server before the call
      const read = await query.execute({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes, number: ticket, attachmentId, offset, origin: ctx.panelUrl });
      if (read.isErr()) {
        const refusal = read.unwrapErr();
        switch (refusal.kind) {
          case 'not_available':
            return { kind: 'refused', reason: 'unavailable', text: GET_ATTACHMENT_NOT_AVAILABLE_TEXT };
          case 'expired':
            return { kind: 'refused', reason: 'unavailable', text: GET_ATTACHMENT_EXPIRED_TEXT };
          case 'invalid_offset':
            return { kind: 'refused', reason: 'invalid_arguments', text: GET_ATTACHMENT_INVALID_OFFSET_TEXT };
          case 'not_found':
            return { kind: 'refused', reason: 'not_found', text: GET_ATTACHMENT_NOT_FOUND_TEXT };
        }
      }
      const delivery = read.unwrap();
      return { kind: 'ok', data: resultOf(delivery), ...(delivery.image === undefined ? {} : { images: [{ data: delivery.image.data, mimeType: delivery.image.mimeType }] }) };
    },
  };
}
