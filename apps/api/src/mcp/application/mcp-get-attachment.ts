import type { McpOAuthClientId } from '@tasuke/contracts';
import { MCP_ATTACHMENT_NAME_LENGTH } from '@tasuke/contracts';
import { CUSTOMER_EMAIL_MARK } from '../../ticketing/application/customer-address-redaction.js';
import type { McpClientId } from '../../installation/application/mcp-client.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { protectedFileName } from '../../ticketing/application/get-ticket-conversation.js';
import type { AttachmentDownload, OpenAttachment } from '../../ticketing/application/open-attachment.js';
import type { TicketTexts } from '../../ticketing/application/ports/ticket-texts.reader.js';
import type { RecordAttachmentObtained } from '../../ticketing/application/record-attachment-obtained.js';
import type { TicketFactsReader } from '../../ticketing/application/ports/ticket-facts.reader.js';
import { ATTACHMENT_TYPES, MEDIA_TYPE_OF } from '../../ticketing/domain/attachment-type.js';
import type { AttachmentType } from '../../ticketing/domain/attachment-type.js';
import { AttachmentExpiredError, AttachmentNotAvailableError } from '../../ticketing/domain/ticketing.errors.js';
import { MCP_ATTACHMENTS_SCOPE } from '../domain/mcp-oauth-clients.js';
import { isMcpInlineImage, isMcpTextMediaType, MCP_TEXT_PAGE_CHARS } from '../domain/mcp-attachment-delivery.js';
import { decodeMcpText } from '../domain/mcp-text-decoding.js';
import type { IssueMcpAttachmentDownloadLink } from './issue-mcp-attachment-download-link.js';
import type { McpAttachmentAccess } from './mcp-attachment-access.js';
import type { McpCaller } from './mcp-caller.js';
import type { McpContentAccess } from './mcp-content-access.js';

/** The OAuth scopes of `get_attachment`: a token needs ANY of them besides `mcp:tickets`; the scope of the message's kind is checked at call time (ADR-0157 §2). */
export const GET_ATTACHMENT_SCOPES: readonly string[] = [MCP_ATTACHMENTS_SCOPE];

export interface McpGetAttachmentQuery extends McpCaller {
  /** The ticket's exact number: it only finds the ticket (the access check decides). */
  readonly number: string;
  readonly attachmentId: string;
  /** Where to continue a text file, in characters; absent or 0 is the first page. */
  readonly offset?: number | undefined;
  /** The organization's panel address, from which the download link is built; absent when the gate does not know it (no link is then given). */
  readonly origin?: string | undefined;
}

/** Why nothing was handed over, closed: `not_found` is every key that failed and says nothing of which (ADR-0157 §2); the other three are what the panel tells the agent too. */
export type McpAttachmentRefusal = { readonly kind: 'not_found' } | { readonly kind: 'not_available' } | { readonly kind: 'expired' } | { readonly kind: 'invalid_offset' };

/** What `get_attachment` hands over. PERSONAL DATA in `name`, `text` and `image`: never in a log or a span. The image is base64 and travels as a content block, never in the structured data. */
export interface McpAttachmentDelivery {
  readonly name: string;
  readonly type: string;
  readonly size: number;
  /** The single-use link, only on the first page. */
  readonly download?: { readonly url: string; readonly expiresAt: Date };
  readonly text?: { readonly content: string; readonly offset: number; readonly nextOffset?: number };
  readonly image?: { readonly data: string; readonly mimeType: string };
}

export interface McpGetAttachmentDeps {
  readonly facts: Pick<TicketFactsReader, 'idOfNumber'>;
  readonly access: Pick<McpAttachmentAccess, 'check'>;
  readonly open: Pick<OpenAttachment, 'execute'>;
  readonly link: Pick<IssueMcpAttachmentDownloadLink, 'execute'>;
  readonly record: Pick<RecordAttachmentObtained, 'execute'>;
  /** The reader of the customer's e-mail that `get_ticket_conversation` and the download redact with (ADR-0104 §4, ADR-0157 §4). */
  readonly texts: Pick<TicketTexts, 'redactionOf'>;
  readonly content: Pick<McpContentAccess, 'kindsInAnyOf'>;
}

async function bufferOf(content: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of content) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** Stops a stream nobody will read (an object held by the store is released). */
async function discard(content: AsyncIterable<Uint8Array>): Promise<void> {
  await content[Symbol.asyncIterator]().return?.();
}

/** The type of a file by the media type it is served as; `undefined` for one that is none of ours. */
const attachmentTypeOf = (mediaType: string): AttachmentType | undefined => ATTACHMENT_TYPES.find((type) => MEDIA_TYPE_OF[type] === mediaType);

/** The UTF-16 index after `count` characters (code points) from `from`, or the end of the text when it has fewer; a surrogate pair is one character. */
function indexAfter(text: string, from: number, count: number): number {
  let index = from;
  for (let left = count; left > 0 && index < text.length; left -= 1) {
    const code = text.charCodeAt(index);
    index += code >= 0xd800 && code <= 0xdbff && index + 1 < text.length && (text.charCodeAt(index + 1) & 0xfc00) === 0xdc00 ? 2 : 1;
  }
  return index;
}

/**
 * ADR-0157 §3-§6, `get_attachment` behind the keys: who may read the file is `McpAttachmentAccess` (§2, every failure the same `not_found`); the file is then opened
 * with the panel's policy as the agent (`OpenAttachment`: antivirus 409, retention 410). On the first page (no `offset`, or 0) the fact goes to the ticket's
 * history BEFORE anything leaves (§6: if it cannot be kept, nothing is handed over) and the single-use link is issued (§5); a later page carries neither. A text
 * file (§3) is decoded by `decodeMcpText` (BOM, UTF-8 or Windows-1252) with the customer's exact e-mail replaced (§4), BEFORE it is paged so an address is never cut by a page, in pages of
 * `MCP_TEXT_PAGE_CHARS` characters; a PNG, JPEG, GIF or WebP up to 5 MiB also goes as an image; any other type, by the link alone, whose bytes are never read here.
 */
export class McpGetAttachment {
  constructor(private readonly deps: McpGetAttachmentDeps) {}

  async execute(query: McpGetAttachmentQuery): Promise<Result<McpAttachmentDelivery, McpAttachmentRefusal>> {
    const { actor, client } = query;
    if (actor.type !== 'AGENT' || client === 'slackbot') return Err({ kind: 'not_found' });
    const id = await this.deps.facts.idOfNumber(query.number);
    if (id.isNone()) return Err({ kind: 'not_found' });
    const ticketId = id.unwrap();
    const granted = await this.deps.access.check({ actor, client, scopes: query.scopes, ticketId, attachmentId: query.attachmentId });
    if (granted === undefined) return Err({ kind: 'not_found' });

    const opened = await this.deps.open.execute({ actor, ticketId, attachmentId: query.attachmentId });
    if (opened.isErr()) {
      const error = opened.unwrapErr();
      if (error instanceof AttachmentNotAvailableError) return Err({ kind: 'not_available' });
      if (error instanceof AttachmentExpiredError) return Err({ kind: 'expired' });
      return Err({ kind: 'not_found' });
    }
    return this.deliver(query, { ...actor, viaMcpClient: client }, ticketId, opened.unwrap());
  }

  private async deliver(query: McpGetAttachmentQuery, actor: ActorRef & { readonly type: 'AGENT'; readonly viaMcpClient: McpOAuthClientId }, ticketId: string, file: AttachmentDownload): Promise<Result<McpAttachmentDelivery, McpAttachmentRefusal>> {
    const offset = query.offset ?? 0;
    const isText = isMcpTextMediaType(file.contentType);
    const type = attachmentTypeOf(file.contentType);
    const isImage = type !== undefined && isMcpInlineImage(type, file.size);
    if (offset > 0 && !isText) {
      await discard(file.content);
      return Err({ kind: 'invalid_offset' });
    }
    const first = offset === 0;
    // The text is read (and its page found) before anything is recorded, so a bad offset leaves no fact.
    let page: { readonly content: string; readonly nextOffset?: number } | undefined;
    let redaction: Awaited<ReturnType<TicketTexts['redactionOf']>> | undefined;
    if (isText) {
      redaction = await this.deps.texts.redactionOf([ticketId], CUSTOMER_EMAIL_MARK);
      const whole = redaction.redact(decodeMcpText(await bufferOf(file.content)));
      const start = indexAfter(whole, 0, offset);
      if (offset > 0 && start >= whole.length) return Err({ kind: 'invalid_offset' });
      const end = indexAfter(whole, start, MCP_TEXT_PAGE_CHARS);
      page = { content: whole.slice(start, end), ...(end < whole.length ? { nextOffset: offset + MCP_TEXT_PAGE_CHARS } : {}) };
    }
    const image = isImage ? { data: (await bufferOf(file.content)).toString('base64'), mimeType: file.contentType } : undefined;
    if (!isText && !isImage) await discard(file.content);

    let download: McpAttachmentDelivery['download'];
    if (first) {
      const recorded = await this.deps.record.execute({ actor, ticketId, attachmentId: query.attachmentId });
      if (recorded.isErr()) return Err({ kind: 'not_found' });
      if (query.origin !== undefined) download = await this.deps.link.execute({ actor, ticketId, attachmentId: query.attachmentId, origin: query.origin });
    }

    const redactor = redaction ?? (await this.deps.texts.redactionOf([ticketId], CUSTOMER_EMAIL_MARK));
    return Ok({
      name: protectedFileName(file.filename, redactor, MCP_ATTACHMENT_NAME_LENGTH) ?? '',
      type: file.contentType,
      size: file.size,
      ...(download === undefined ? {} : { download }),
      ...(page === undefined ? {} : { text: { content: page.content, offset, ...(page.nextOffset === undefined ? {} : { nextOffset: page.nextOffset }) } }),
      ...(image === undefined ? {} : { image }),
    });
  }

  /** ADR-0157 §3: listed for an agent through an OAuth client that may receive the attachments in one of their products; never an authorization (the call checks again). */
  async listedFor(caller: McpCaller): Promise<boolean> {
    const { actor } = caller;
    if (actor.type !== 'AGENT' || caller.client === 'slackbot') return false;
    const kinds = await this.deps.content.kindsInAnyOf(caller.client as McpClientId, actor.memberships.map((membership) => membership.productId));
    return kinds.includes('attachments');
  }
}
