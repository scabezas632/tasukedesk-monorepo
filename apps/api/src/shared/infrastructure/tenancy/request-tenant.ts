import type { TenantId } from '../../kernel/tenant-id.js';
import { DEFAULT_TENANT_ID } from './default-tenant.js';
import type { TenantContext } from './tenant-context.js';

/**
 * What a guard asks once it knows a request is worth authenticating: the tenant of this request, stamped on the `TenantContext` and returned so the
 * guard puts it on the `ActorRef` too (ADR-0030). A port, so a guard never decides the tenancy mode by itself.
 */
export interface RequestTenant {
  stamp(): TenantId;
}

/**
 * Single mode (`TENANCY_MODE=single`, the self-hosted installation): every request belongs to the default tenant. The global directory that resolves
 * a tenant from a product key, an API key, a session or a subdomain replaces it in hosted mode.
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
