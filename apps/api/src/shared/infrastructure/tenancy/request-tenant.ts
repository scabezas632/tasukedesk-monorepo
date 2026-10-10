import type { TenantId } from '../../kernel/tenant-id.js';
import { DEFAULT_TENANT_ID } from './default-tenant.js';
import type { TenantContext } from './tenant-context.js';

/**
 * The tenant of a request that brings no key the global directory knows (ADR-0030): the guardless sign-in routes (token exchange, opening a panel session),
 * and a refresh or logout whose token no session holds. Stamped on the `TenantContext` and returned. The guards never ask it: they resolve the tenant of the
 * key a request brings through the directory (`TenantResolver`). A port, so no route decides the tenancy mode by itself.
 */
export interface RequestTenant {
  stamp(): TenantId;
}

/**
 * Single mode (`TENANCY_MODE=single`, the self-hosted installation): such a request belongs to the default tenant. In hosted mode the panel's subdomain
 * (S9) or a tenant hint (S8) will name it.
 */
export class SingleTenantRequestTenant implements RequestTenant {
  constructor(
    private readonly context: TenantContext,
    private readonly tenantId: TenantId = DEFAULT_TENANT_ID,
  ) {}

  stamp(): TenantId {
    this.context.set(this.tenantId);
    return this.tenantId;
  }
}
