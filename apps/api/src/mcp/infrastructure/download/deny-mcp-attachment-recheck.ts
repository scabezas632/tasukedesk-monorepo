import type { McpAttachmentRecheck } from '../../application/ports/mcp-attachment-download.js';

/**
 * The provider of `MCP_ATTACHMENT_RECHECK` until `get_attachment` provides the real one: it answers `false` to everything, so a download link is never served by a
 * build that cannot yet say whether the file may still be read (fail closed). The tool replaces this provider with the check of ADR-0157 §2.
 */
export class DenyMcpAttachmentRecheck implements McpAttachmentRecheck {
  allows(_query: Parameters<McpAttachmentRecheck['allows']>[0]): Promise<boolean> {
    return Promise.resolve(false);
  }
}
