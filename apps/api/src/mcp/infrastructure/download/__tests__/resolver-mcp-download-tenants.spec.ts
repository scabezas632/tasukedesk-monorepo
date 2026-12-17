import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { CredentialTenant } from '../../../../shared/infrastructure/tenancy/tenant-resolver.js';
import { ResolverMcpDownloadTenants } from '../resolver-mcp-download-tenants.js';

const entering = (standing: CredentialTenant) => new ResolverMcpDownloadTenants({ stampFromAgentToken: () => Promise.resolve(standing) });

describe('ResolverMcpDownloadTenants', () => {
  it('enters an organization the directory holds ACTIVE', async () => {
    expect(await entering({ kind: 'ACTIVE', tenantId: TEST_TENANT_ID }).enter(TEST_TENANT_ID)).toBe(true);
  });

  it.each([{ kind: 'SUSPENDED' }, { kind: 'UNKNOWN' }] as const)('refuses an organization that is %j', async (standing) => {
    expect(await entering(standing).enter(TEST_TENANT_ID)).toBe(false);
  });
});
