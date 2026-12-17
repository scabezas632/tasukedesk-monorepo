import type { Clock } from '../../shared/kernel/clock.js';
import { MCP_ATTACHMENT_NAME_LENGTH } from '@tasuke/contracts';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { protectedFileName } from '../../ticketing/application/get-ticket-conversation.js';
import { CUSTOMER_EMAIL_MARK } from '../../ticketing/application/customer-address-redaction.js';
import type { OpenAttachment } from '../../ticketing/application/open-attachment.js';
import type { TicketTexts } from '../../ticketing/application/ports/ticket-texts.reader.js';
import { AttachmentExpiredError, AttachmentNotAvailableError, AttachmentNotFoundError } from '../../ticketing/domain/ticketing.errors.js';
import { isMcpTextMediaType } from '../domain/mcp-attachment-delivery.js';
import { decodeMcpText } from '../domain/mcp-text-decoding.js';
import type { McpAttachmentDownloadLinkStore, McpAttachmentRecheck, McpDownloadAgents, McpDownloadTenants, McpDownloadTokens } from './ports/mcp-attachment-download.js';

/** A file to send to whoever holds the link: its facts and its bytes, as a stream. */
export interface McpAttachmentFile {
  /** PERSONAL DATA, but protected: the name the person gave it, plain and with the e-mail replaced, for the `Content-Disposition` of the answer only. */
  readonly filename: string;
  readonly contentType: string;
  /** The size of what is sent: a text file with the e-mail replaced is not the size it was stored with. */
  readonly size: number;
  readonly content: AsyncIterable<Uint8Array>;
}

/** Everything that makes a link useless is this one refusal, so nobody learns which of them it was. 409 and 410 are what the panel tells the agent too. */
export type DownloadMcpAttachmentError = AttachmentNotFoundError | AttachmentNotAvailableError | AttachmentExpiredError;

export interface DownloadMcpAttachmentDeps {
  readonly tenants: McpDownloadTenants;
  readonly tokens: McpDownloadTokens;
  readonly links: McpAttachmentDownloadLinkStore;
  readonly clock: Clock;
  readonly agents: McpDownloadAgents;
  readonly recheck: McpAttachmentRecheck;
  readonly open: Pick<OpenAttachment, 'execute'>;
  /** The same reader of the customer's e-mail that `get_ticket_conversation` redacts its texts with (ADR-0104 §4). */
  readonly texts: Pick<TicketTexts, 'redactionOf'>;
}

async function bufferOf(content: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of content) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/**
 * ADR-0157 §5: the use of a single-use download link, the one credential of a public route. In order, and every failure before the file is the same
 * `AttachmentNotFoundError`:
 * 1. the token names an organization the directory still holds ACTIVE, which is entered;
 * 2. the link is spent in one atomic write (a used, expired or unknown link is the same refusal), BEFORE anything else, so a link never serves twice;
 * 3. the agent of the link is rebuilt now, as Tasuke holds them (golden rule 9: never from what was stored), and marked with the client of the link; a deactivated one fails;
 * 4. `McpAttachmentRecheck` asks the conditions of §2 again (a key turned off in these minutes, a message that no longer is readable);
 * 5. `OpenAttachment` opens the file as that agent, with the policy of the panel (404, 409, 410).
 * A text file is read whole (at most the 10 MiB of ADR-0049), decoded by `decodeMcpText`, and leaves in UTF-8 with the customer's exact e-mail replaced by the usual mark (ADR-0157 §4); any other type
 * streams unchanged. Nothing is logged here: never the token, never a name or a content.
 */
export class DownloadMcpAttachment {
  constructor(private readonly deps: DownloadMcpAttachmentDeps) {}

  async execute(presented: string): Promise<Result<McpAttachmentFile, DownloadMcpAttachmentError>> {
    const { tenants, tokens, links, clock, agents, recheck, open } = this.deps;
    const parsed = tokens.parse(presented);
    if (parsed === undefined || !(await tenants.enter(parsed.tenantId))) return Err(new AttachmentNotFoundError());
    const consumed = await links.consume(parsed.hash, clock.now());
    if (consumed.isNone()) return Err(new AttachmentNotFoundError());
    const link = consumed.unwrap();
    if (link.tenantId !== parsed.tenantId) return Err(new AttachmentNotFoundError());
    const agent = await agents.actorOf(link.tenantId, link.agentId);
    if (agent === undefined) return Err(new AttachmentNotFoundError());
    const actor = { ...agent, viaMcpClient: link.mcpClient };
    if (!(await recheck.allows({ actor, client: link.mcpClient, ticketId: link.ticketId, attachmentId: link.attachmentId }))) return Err(new AttachmentNotFoundError());

    const opened = await open.execute({ actor, ticketId: link.ticketId, attachmentId: link.attachmentId });
    if (opened.isErr()) {
      const error = opened.unwrapErr();
      return Err(error instanceof AttachmentNotAvailableError || error instanceof AttachmentExpiredError ? error : new AttachmentNotFoundError());
    }
    const file = opened.unwrap();
    const redaction = await this.deps.texts.redactionOf([link.ticketId], CUSTOMER_EMAIL_MARK);
    // The name is text a person wrote: it leaves as the tool answer names it (plain, the e-mail replaced, cut), never the raw one.
    const filename = protectedFileName(file.filename, redaction, MCP_ATTACHMENT_NAME_LENGTH) ?? 'attachment';
    if (!isMcpTextMediaType(file.contentType)) return Ok({ filename, contentType: file.contentType, size: file.size, content: file.content });

    const redacted = Buffer.from(redaction.redact(decodeMcpText(await bufferOf(file.content))), 'utf8');
    return Ok({ filename, contentType: file.contentType, size: redacted.length, content: (async function* (): AsyncGenerator<Uint8Array> { yield redacted; })() });
  }
}
