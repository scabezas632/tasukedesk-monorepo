import type { McpOAuthClientId } from '@tasuke/contracts/mcp-client-ids';
import type { AgentActorRef } from '../../identity/application/actor-ref.assembler.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { MCP_DOWNLOAD_LINK_TTL_SECONDS } from '../domain/mcp-attachment-delivery.js';
import type { McpAttachmentDownloadLinkStore, McpDownloadTokens } from './ports/mcp-attachment-download.js';

export interface IssueMcpAttachmentDownloadLinkCommand {
  /** The agent, through the OAuth client the grant names (`viaMcpClient`, set by the gate and never by a request). */
  readonly actor: AgentActorRef & { readonly viaMcpClient: McpOAuthClientId };
  readonly ticketId: string;
  readonly attachmentId: string;
  /** The origin of the organization, as the gate built it (`McpOAuthContext.panelUrl`): never a request's host. */
  readonly origin: string;
}

export interface McpAttachmentDownloadLinkIssued {
  readonly url: string;
  readonly expiresAt: Date;
}

export interface IssueMcpAttachmentDownloadLinkDeps {
  readonly links: McpAttachmentDownloadLinkStore;
  readonly tokens: McpDownloadTokens;
  readonly clock: Clock;
}

/**
 * ADR-0157 §5: the single-use link `get_attachment` gives for a file, at `<origin>/v1/mcp/attachment-downloads/<token>`, valid five minutes. It decides nothing about
 * who may read the file: the tool does that BEFORE calling it, and `DownloadMcpAttachment` asks again when the link is used. It only persists the link, by the hash
 * of its token.
 */
export class IssueMcpAttachmentDownloadLink {
  constructor(private readonly deps: IssueMcpAttachmentDownloadLinkDeps) {}

  async execute(command: IssueMcpAttachmentDownloadLinkCommand): Promise<McpAttachmentDownloadLinkIssued> {
    const { links, tokens, clock } = this.deps;
    const { actor } = command;
    const token = tokens.issue(actor.tenantId);
    const createdAt = clock.now();
    const expiresAt = new Date(createdAt.getTime() + MCP_DOWNLOAD_LINK_TTL_SECONDS * 1000);
    await links.save({ tokenHash: token.hash, tenantId: actor.tenantId, ticketId: command.ticketId, attachmentId: command.attachmentId, agentId: actor.agentId, mcpClient: actor.viaMcpClient, createdAt, expiresAt });
    return { url: `${command.origin}/v1/mcp/attachment-downloads/${token.value}`, expiresAt };
  }
}
