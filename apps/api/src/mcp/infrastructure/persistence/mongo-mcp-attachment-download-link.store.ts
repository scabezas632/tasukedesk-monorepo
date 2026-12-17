import type { McpOAuthClientId } from '@tasuke/contracts/mcp-client-ids';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { McpAttachmentDownloadLink, McpAttachmentDownloadLinkStore } from '../../application/ports/mcp-attachment-download.js';
import type { McpAttachmentDownloadLinkDoc } from './mcp-attachment-download-link.schema.js';

const linkOf = (doc: McpAttachmentDownloadLinkDoc): McpAttachmentDownloadLink => ({
  tokenHash: doc._id,
  tenantId: TenantId(fromBinary(doc.tenantId)),
  ticketId: doc.ticketId,
  attachmentId: doc.attachmentId,
  agentId: fromBinary(doc.agentId),
  mcpClient: doc.mcpClient as McpOAuthClientId,
  createdAt: doc.createdAt,
  expiresAt: doc.expiresAt,
});

/**
 * `McpAttachmentDownloadLinkStore` behind the tenant chokepoint (ADR-0157 §5). Consuming is one conditional `findOneAndUpdate` on an unused, live link: of any
 * number of presentations exactly one wins. Outside any unit of work: the link is spent even if what follows fails, so it can never serve twice.
 */
export class MongoMcpAttachmentDownloadLinkStore implements McpAttachmentDownloadLinkStore {
  constructor(private readonly links: TenantScopedCollection<McpAttachmentDownloadLinkDoc>) {}

  async save(link: McpAttachmentDownloadLink): Promise<void> {
    await this.links.create([
      {
        _id: link.tokenHash,
        ticketId: link.ticketId,
        attachmentId: link.attachmentId,
        agentId: toBinary(link.agentId),
        mcpClient: link.mcpClient,
        createdAt: link.createdAt,
        expiresAt: link.expiresAt,
        usedAt: null,
      },
    ]);
  }

  async consume(tokenHash: string, now: Date): Promise<Option<McpAttachmentDownloadLink>> {
    const spent = await this.links.findOneAndUpdate({ _id: tokenHash, usedAt: null, expiresAt: { $gt: now } }, { $set: { usedAt: now } }, { outsideTransaction: true });
    return spent === null ? None : Some(linkOf(spent));
  }
}
