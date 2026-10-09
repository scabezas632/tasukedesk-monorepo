import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { TenantSlugTakenError } from './tenant.errors.js';
import type { Tenant } from './tenant.js';

/** The tenants themselves: not data OF a tenant, so the store is never scoped to one (ADR-0030; the global directory takes it over later). */
export interface TenantRepository {
  findById(id: TenantId): Promise<Option<Tenant>>;
  findBySlug(slug: string): Promise<Option<Tenant>>;
  /** `Err(TenantSlugTakenError)` when another tenant has the slug: the unique index decides, so two concurrent writers cannot both win. */
  save(tenant: Tenant): Promise<Result<void, ConcurrencyError | TenantSlugTakenError>>;
}
