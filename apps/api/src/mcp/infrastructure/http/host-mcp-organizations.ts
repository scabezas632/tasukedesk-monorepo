import { None } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { McpOrganization, McpOrganizations } from '../../application/ports/mcp-authorization.js';

/** What the resolution needs of the configuration: the mode, and the address it builds origins from (never a request's). */
export type McpOrganizationAddress = { readonly mode: 'single'; readonly publicUrl?: string } | { readonly mode: 'hosted'; readonly panelBaseUrl?: string };

/** A lowercase DNS label, the shape of an organization's slug. */
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * ADR-0103 §9: the organization of a request to the authorization server, from its host. Single mode: the default organization, at `PUBLIC_URL` (without it there
 * is no authorization server: the issuer could not be named). Hosted mode: the slug of the subdomain of `PANEL_BASE_URL`, found by the `organizations-by-slug.ts`
 * rule (a reserved slug or an organization that is not ACTIVE is never found), its origin built from the base and the slug. The host only picks the slug: the
 * origin, the issuer and the resource never copy it. The organization's tenant is stamped on the request.
 */
export class HostMcpOrganizations implements McpOrganizations {
  constructor(
    private readonly address: McpOrganizationAddress,
    private readonly organizations: { stamp(slug: string): Promise<Option<TenantId>> },
    private readonly singleTenant: { stamp(): Option<TenantId> },
  ) {}

  async ofHost(host: string | undefined): Promise<Option<McpOrganization>> {
    const named = this.originOf(host);
    if (named === undefined) return None;
    const tenant = named.slug === undefined ? this.singleTenant.stamp() : await this.organizations.stamp(named.slug);
    return tenant.map((tenantId) => ({ tenantId, origin: named.origin }));
  }

  /**
   * The origin a host would be the organization of, WITHOUT asking whether that organization exists (ADR-0103 §8: the metadata answer the same for a well-formed
   * subdomain nobody has, so nothing tells which organizations exist). `undefined` when the host cannot be one (another domain, a deeper subdomain, no address).
   */
  originOf(host: string | undefined): { readonly origin: string; readonly slug?: string } | undefined {
    const { address } = this;
    if (address.mode === 'single') return address.publicUrl === undefined ? undefined : { origin: new URL(address.publicUrl).origin };
    if (address.panelBaseUrl === undefined || host === undefined) return undefined;
    const base = new URL(address.panelBaseUrl);
    const suffix = `.${base.host}`;
    const lowered = host.toLowerCase();
    if (!lowered.endsWith(suffix)) return undefined;
    const slug = lowered.slice(0, -suffix.length);
    return LABEL.test(slug) ? { origin: `${base.protocol}//${slug}.${base.host}`, slug } : undefined;
  }
}
