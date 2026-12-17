import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

/** Among each organization's collections: the download route enters the organization the token names before it reads the link (ADR-0157 §5). */
export const MCP_ATTACHMENT_DOWNLOADS_COLLECTION = 'mcp_attachment_downloads';
/** A link lives five minutes; the TTL index drops it an hour after it expired, so a used or late link is gone soon without a job of ours. */
export const MCP_ATTACHMENT_DOWNLOAD_RETENTION_SECONDS = 3600;

/**
 * A single-use download link (ADR-0157 §5). `_id` is the SHA-256 of its 256-bit token, which is never stored: unique across organizations, so no second index
 * is needed to settle two links with the same hash. Ids only: no file name, no content (golden rule 7). `usedAt` is the one atomic write that spends it.
 * A new collection: nothing existing changes shape, and its indexes are built from this schema like those of the grants.
 */
export interface McpAttachmentDownloadLinkDoc {
  _id: string;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  ticketId: string;
  attachmentId: string;
  agentId: Binary;
  mcpClient: string;
  createdAt: Date;
  expiresAt: Date;
  usedAt: Date | null;
}

export const McpAttachmentDownloadLinkSchema = new Schema<McpAttachmentDownloadLinkDoc>(
  {
    _id: { type: String, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: String, required: true },
    attachmentId: { type: String, required: true },
    agentId: { type: Schema.Types.UUID, required: true },
    mcpClient: { type: String, required: true },
    createdAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
  },
  { collection: MCP_ATTACHMENT_DOWNLOADS_COLLECTION, versionKey: false, timestamps: false },
);
McpAttachmentDownloadLinkSchema.index({ tenantId: 1, _id: 1 });
McpAttachmentDownloadLinkSchema.index({ expiresAt: 1 }, { expireAfterSeconds: MCP_ATTACHMENT_DOWNLOAD_RETENTION_SECONDS });
