import { None, Some } from '../../kernel/result.js';
import type { Option } from '../../kernel/result.js';
import type { TenantId } from '../../kernel/tenant-id.js';
import { DEFAULT_TENANT_ID } from './default-tenant.js';
import type { TenantContext } from './tenant-context.js';

/**
 * The tenant of a request that brings no key the global directory knows and names no organization (ADR-0030): the guardless sign-in routes (token exchange,
 * opening a panel session) without a `tenant` slug, and a refresh or logout whose token no session holds. Stamped on the `TenantContext` and returned, or `None`
 * when the configured mode has no such tenant. The guards never ask it: they resolve the tenant of the key a request brings through the directory
 * (`TenantResolver`). A port, so no route decides the tenancy mode by itself.
 */
export interface RequestTenant {
  stamp(): Option<TenantId>;
}

/** Single mode (`TENANCY_MODE=single`, the self-hosted installation): such a request belongs to the default tenant. */
export class SingleTenantRequestTenant implements RequestTenant {
  constructor(
    private readonly context: TenantContext,
    private readonly tenantId: TenantId = DEFAULT_TENANT_ID,
  ) {}

  stamp(): Option<TenantId> {
    this.context.set(this.tenantId);
    return Some(this.tenantId);
  }
}

/**
 * Hosted mode (`TENANCY_MODE=hosted`, S9): there is no default tenant, so a request that names no organization belongs to none and nothing is stamped. Each route
 * answers it as it answers an unknown organization (a sign-in: the generic 401; the sign-in options: an empty list; a logout: 204).
 */
export class HostedRequestTenant implements RequestTenant {
  stamp(): Option<TenantId> {
    return None;
  }
}
