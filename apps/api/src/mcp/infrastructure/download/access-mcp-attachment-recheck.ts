import type { McpAttachmentAccess } from '../../application/mcp-attachment-access.js';
import type { McpAttachmentRecheck } from '../../application/ports/mcp-attachment-download.js';

/**
 * ADR-0157 §5: the re-check of a download link when it is used, with the same check `get_attachment` ran (`McpAttachmentAccess`, §2) as the agent and the client of the
 * link. There is no token at download time, so the keys alone decide. Fail closed: a check that throws answers `false`.
 */
export class AccessMcpAttachmentRecheck implements McpAttachmentRecheck {
  constructor(private readonly access: Pick<McpAttachmentAccess, 'check'>) {}

  async allows(query: Parameters<McpAttachmentRecheck['allows']>[0]): Promise<boolean> {
    try {
      const { actor, client, ticketId, attachmentId } = query;
      return (await this.access.check({ actor, client, ticketId, attachmentId })) !== undefined;
    } catch {
      return false;
    }
  }
}
