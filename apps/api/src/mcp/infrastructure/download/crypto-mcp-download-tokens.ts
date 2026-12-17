import { createHash, randomBytes } from 'node:crypto';
import { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { IssuedMcpDownloadToken, McpDownloadTokens } from '../../application/ports/mcp-attachment-download.js';

const PREFIX = 'tsd_';
/** Canonical UUID text, then 32 random bytes in base64url without padding (43 characters). */
const TOKEN = /^tsd_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');

/**
 * ADR-0157 §5: `tsd_<organization>.<256 random bits>`. The organization is only there so the public route can enter it before reading the link (as the `tid` of an
 * access token does, ADR-0030 §3); the secret is what proves anything, and only the SHA-256 of the whole token is stored.
 */
export class CryptoMcpDownloadTokens implements McpDownloadTokens {
  issue(tenantId: TenantId): IssuedMcpDownloadToken {
    const value = `${PREFIX}${tenantId}.${randomBytes(32).toString('base64url')}`;
    return { value, hash: hashOf(value) };
  }

  parse(presented: string): { readonly tenantId: TenantId; readonly hash: string } | undefined {
    const match = TOKEN.exec(presented);
    return match?.[1] === undefined ? undefined : { tenantId: TenantId(match[1]), hash: hashOf(presented) };
  }
}
