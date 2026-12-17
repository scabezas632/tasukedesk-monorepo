import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { TenantId } from '../../../../shared/kernel/tenant-id.js';
import { CryptoMcpDownloadTokens } from '../crypto-mcp-download-tokens.js';

const tokens = new CryptoMcpDownloadTokens();

describe('CryptoMcpDownloadTokens (ADR-0157 §5)', () => {
  it('draws a 256-bit random secret that names the organization, and stores the SHA-256 of the whole token', () => {
    const issued = tokens.issue(TEST_TENANT_ID);
    expect(issued.value).toMatch(/^tsd_[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/);
    expect(issued.hash).toBe(createHash('sha256').update(issued.value).digest('hex'));
    expect(issued.value).not.toContain(issued.hash);
  });

  it('never draws the same token twice', () => {
    expect(new Set(Array.from({ length: 50 }, () => tokens.issue(TEST_TENANT_ID).value)).size).toBe(50);
  });

  it('reads back the organization and the hash of a token it issued', () => {
    const issued = tokens.issue(TEST_TENANT_ID);
    expect(tokens.parse(issued.value)).toEqual({ tenantId: TEST_TENANT_ID, hash: issued.hash });
  });

  it.each(['', 'tsd_', 'abc', 'tsd_x.y', `tsp_${TEST_TENANT_ID}.${'a'.repeat(43)}`, `tsd_${TEST_TENANT_ID}.${'a'.repeat(42)}`, `tsd_${TEST_TENANT_ID}.${'a'.repeat(44)}`, `tsd_${TEST_TENANT_ID}.${'a'.repeat(42)}!`, `tsd_${TEST_TENANT_ID}.${'a'.repeat(43)}\n`])(
    'does not accept %j as a token',
    (presented) => {
      expect(tokens.parse(presented)).toBeUndefined();
    },
  );

  it('accepts the shape of any organization id, and tells the organization of two tokens apart', () => {
    const other = TenantId('00000000-0000-7000-8000-0000000000ee');
    expect(tokens.parse(tokens.issue(other).value)?.tenantId).toBe(other);
  });
});
