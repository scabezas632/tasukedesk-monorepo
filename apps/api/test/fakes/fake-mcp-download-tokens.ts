import { createHash } from 'node:crypto';
import type { IssuedMcpDownloadToken, McpDownloadTokens } from '../../src/mcp/application/ports/mcp-attachment-download.js';
import { TenantId } from '../../src/shared/kernel/tenant-id.js';

const TOKEN_FORMAT = /^tsd_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');

/** Deterministic download tokens (a counter) with the real `tsd_<organization>.<secret>` format, so application tests need no randomness and no infrastructure. */
export class FakeMcpDownloadTokens implements McpDownloadTokens {
  private counter = 0;

  issue(tenantId: TenantId): IssuedMcpDownloadToken {
    this.counter += 1;
    const value = `tsd_${tenantId}.${this.counter.toString(16).padStart(43, '0')}`;
    return { value, hash: hashOf(value) };
  }

  parse(presented: string): { readonly tenantId: TenantId; readonly hash: string } | undefined {
    const match = TOKEN_FORMAT.exec(presented);
    return match?.[1] === undefined ? undefined : { tenantId: TenantId(match[1]), hash: hashOf(presented) };
  }
}
