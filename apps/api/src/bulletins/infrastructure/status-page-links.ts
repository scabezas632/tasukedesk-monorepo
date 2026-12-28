import type { StatusDomain } from '../../config/status-public-urls.config.js';
import type { Option } from '../../shared/kernel/result.js';
import { TenantId } from '../../shared/kernel/tenant-id.js';
import type { StatusPageLinks } from '../application/ports/status-page-links.js';

/** Where the API serves the pages that have no domain; what the address of each one ends in follows. */
const PATH = '/v1/public/status/';
/** Local development, when no address is set, as in the other links the API writes. */
const LOCAL_API_URL = 'http://localhost:3000';

export interface StatusPageLinksDeps {
  /** `CUSTOMER_PUBLIC_URL`, the address for the customers (ADR-0170 §8). */
  readonly customersUrl: string | undefined;
  /** `API_PUBLIC_URL`, in its place; it may have a path. */
  readonly apiUrl: string | undefined;
  /** `STATUS_PUBLIC_URLS`: there the pages answer at short addresses (`customerAddressMiddleware`). */
  readonly domains: readonly StatusDomain[];
  /** Whether several organizations share the installation (`TENANCY_MODE=hosted`): the address says whose the page is. */
  readonly hosted: boolean;
  readonly tenants: { findById(id: TenantId): Promise<Option<{ readonly slug: string }>> };
}

export class InstallationStatusPageLinks implements StatusPageLinks {
  readonly domains: readonly string[];

  constructor(private readonly deps: StatusPageLinksDeps) {
    this.domains = deps.domains.map(({ name }) => name);
  }

  async baseOf(tenantId: string, domain: string | null): Promise<string> {
    const { customersUrl, apiUrl, domains, hosted, tenants } = this.deps;
    if (domain !== null) {
      const own = domains.find(({ name }) => name === domain);
      if (own === undefined) throw new Error('A status page at a domain that the installation does not have');
      return `${own.url}/`;
    }
    const base = `${customersUrl ?? apiUrl ?? LOCAL_API_URL}${PATH}`;
    if (!hosted) return base;
    const tenant = await tenants.findById(TenantId(tenantId));
    if (tenant.isNone()) throw new Error('A status page of an organization that does not exist');
    return `${base}${tenant.unwrap().slug}/`;
  }
}
