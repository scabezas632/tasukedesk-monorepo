import type { McpOAuthClientId } from '@tasuke/contracts/mcp-client-ids';
import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';

/**
 * ADR-0157 §5: what is kept of a download link. Never the token, only its SHA-256 (`tokenHash`): whoever reads the collection cannot download anything. The ticket and
 * the attachment ids are the ones the agent asked for; whether they still may be read is decided again when the link is used.
 */
export interface McpAttachmentDownloadLink {
  readonly tokenHash: string;
  readonly tenantId: TenantId;
  readonly ticketId: string;
  readonly attachmentId: string;
  readonly agentId: string;
  readonly mcpClient: McpOAuthClientId;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

/** The links of the organization of the context (the tenant is entered before they are used). */
export interface McpAttachmentDownloadLinkStore {
  save(link: McpAttachmentDownloadLink): Promise<void>;
  /**
   * Marks the link used and answers it, in one atomic write: of any number of concurrent calls exactly one gets the link, and a used, expired (`expiresAt <= now`) or
   * unknown link answers `None`, all alike.
   */
  consume(tokenHash: string, now: Date): Promise<Option<McpAttachmentDownloadLink>>;
}

/** A freshly drawn token: `value` goes to the agent once; `hash` is what is stored. */
export interface IssuedMcpDownloadToken {
  readonly value: string;
  readonly hash: string;
}

/**
 * The token of a download link: 256 random bits that also name the organization (`tsd_<tenant>.<secret>`), because the route is public and the organization has to
 * be entered before the link can be read. The name grants nothing: the link is found by the hash of the whole token.
 */
export interface McpDownloadTokens {
  issue(tenantId: TenantId): IssuedMcpDownloadToken;
  /** `undefined` for anything that is not a token this port issues. */
  parse(presented: string): { readonly tenantId: TenantId; readonly hash: string } | undefined;
}

/** Enters the organization a download names, if the directory still holds it ACTIVE (ADR-0030 §3). `false` for an unknown or suspended one. */
export interface McpDownloadTenants {
  enter(tenantId: TenantId): Promise<boolean>;
}

/** The agent of a link, as Tasuke holds them now (golden rule 9): `undefined` for an unknown or deactivated one. */
export interface McpDownloadAgents {
  actorOf(tenantId: TenantId, agentId: string): Promise<AgentActorRef | undefined>;
}

/**
 * ADR-0157 §5: the conditions of §2 asked again when a link is used, as the agent who asked for it, through the MCP client of the link. `get_attachment` decides them
 * (the two keys of `attachments`, the two keys of the message's kind, the ticket's product); this port only asks. The default provider answers `false`, so a link
 * is never served until the tool replaces it.
 */
export interface McpAttachmentRecheck {
  allows(query: { readonly actor: AgentActorRef; readonly client: McpOAuthClientId; readonly ticketId: string; readonly attachmentId: string }): Promise<boolean>;
}
