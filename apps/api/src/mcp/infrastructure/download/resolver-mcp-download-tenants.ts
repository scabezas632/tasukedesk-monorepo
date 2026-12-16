import type { TenantResolver } from '../../../shared/infrastructure/tenancy/tenant-resolver.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { McpDownloadTenants } from '../../application/ports/mcp-attachment-download.js';

/**
 * ADR-0157 §5, ADR-0030 §3: the public route knows no organization until it has entered the one the token names. The global directory decides, as for the `tid` of an
 * access token: an organization it holds ACTIVE is stamped on the request; an unknown or suspended one stamps nothing and is refused like any other bad link.
 */
export class ResolverMcpDownloadTenants implements McpDownloadTenants {
  constructor(private readonly resolver: Pick<TenantResolver, 'stampFromAgentToken'>) {}

  async enter(tenantId: TenantId): Promise<boolean> {
    return (await this.resolver.stampFromAgentToken(tenantId)).kind === 'ACTIVE';
  }
}
