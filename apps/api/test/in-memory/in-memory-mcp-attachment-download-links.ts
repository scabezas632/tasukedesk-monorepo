import type { McpAttachmentDownloadLink, McpAttachmentDownloadLinkStore } from '../../src/mcp/application/ports/mcp-attachment-download.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';

/** `McpAttachmentDownloadLinkStore` in memory, with the semantics of the Mongo one. */
export class InMemoryMcpAttachmentDownloadLinkStore implements McpAttachmentDownloadLinkStore {
  private readonly rows = new Map<string, { link: McpAttachmentDownloadLink; used: boolean }>();

  save(link: McpAttachmentDownloadLink): Promise<void> {
    if (this.rows.has(link.tokenHash)) throw new Error('A download token was drawn twice');
    this.rows.set(link.tokenHash, { link, used: false });
    return Promise.resolve();
  }

  consume(tokenHash: string, now: Date): Promise<Option<McpAttachmentDownloadLink>> {
    const row = this.rows.get(tokenHash);
    if (row === undefined || row.used || row.link.expiresAt <= now) return Promise.resolve(None);
    row.used = true;
    return Promise.resolve(Some(row.link));
  }

  /** The hashes held, for a test that checks nothing but hashes are kept. */
  hashes(): readonly string[] {
    return [...this.rows.keys()];
  }
}
