import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { ApiPublicUrlConfig } from '../config/api-public-url.config.js';

/**
 * F65: the public URL of a provider's client key set (`GET /v1/auth/oidc/{tenant}/{provider}/jwks`), what its administrator registers at the provider for
 * `private_key_jwt`, said by the API itself so the panel never builds it. Known only when the API's public URL is configured (`API_PUBLIC_URL`).
 */
export class ClientKeySetUrls {
  constructor(
    private readonly config: ApiPublicUrlConfig,
    private readonly tenants: { findById(id: TenantId): Promise<Option<{ readonly slug: string }>> },
  ) {}

  /** The URL builder of one organization's providers, or `undefined` when no URL can be said (no public URL configured, the organization not found). */
  async forTenant(tenantId: TenantId): Promise<((providerSlug: string) => string) | undefined> {
    const base = this.config.publicUrl;
    if (base === undefined) return undefined;
    const tenant = await this.tenants.findById(tenantId);
    if (tenant.isNone()) return undefined;
    const tenantSlug = tenant.unwrap().slug;
    return (providerSlug) => `${base}/v1/auth/oidc/${encodeURIComponent(tenantSlug)}/${encodeURIComponent(providerSlug)}/jwks`;
  }
}
