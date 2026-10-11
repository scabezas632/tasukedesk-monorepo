import { None } from '../../kernel/result.js';
import type { Option } from '../../kernel/result.js';
import type { TenantId } from '../../kernel/tenant-id.js';
import type { DirectoryOrganization, OrganizationDirectory } from '../directory/global-directory.js';
import type { TenantContext } from './tenant-context.js';

/** The reserved subdomains of the installation (`ReservedTenantSlugs` of the tenancy context): built-in plus `TENANT_RESERVED_SLUGS`. */
export interface ReservedSlugs {
  has(slug: string): boolean;
}

/**
 * The organization a slug names (S9): what a sign-in names in its body and what the panel looks up for its subdomain. One rule for both: a reserved slug (`default`
 * included, and one the installation reserved after an organization took it) and an organization that is not ACTIVE are never found, exactly like a slug nobody has, so
 * nobody learns which organizations exist or which are suspended. The key set of a provider (`/v1/auth/oidc/{tenant}/{provider}/jwks`) is not a sign-in and keeps
 * `TenantResolver.stampFromTenantSlug`.
 */
export class OrganizationsBySlug {
  constructor(
    private readonly context: TenantContext,
    private readonly directory: OrganizationDirectory,
    private readonly reserved: ReservedSlugs,
  ) {}

  /** The organization, without stamping anything: the panel's public lookup. */
  async find(slug: string): Promise<Option<DirectoryOrganization>> {
    if (this.reserved.has(slug)) return None;
    return this.directory.activeOrganizationOfSlug(slug);
  }

  /** A sign-in that names its organization: stamps its tenant on the request's write-once context and answers it; stamps nothing when there is none. */
  async stamp(slug: string): Promise<Option<TenantId>> {
    const found = await this.find(slug);
    if (found.isNone()) return None;
    const { tenantId } = found.unwrap();
    this.context.set(tenantId);
    return found.map((organization) => organization.tenantId);
  }
}
