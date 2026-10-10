import type { Option } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { TenantRepository } from '../../tenancy/domain/tenant.repository.js';
import type { TenantProfile, TenantProfileReader } from '../application/ports/tenant-profile.reader.js';

/** Adapter of the identity context's `TenantProfileReader` over the tenancy context's repository (the `tenants` of the global directory, ADR-0030 §3). */
export class TenantProfileDirectory implements TenantProfileReader {
  constructor(private readonly tenants: Pick<TenantRepository, 'findById'>) {}

  async profileOf(tenantId: TenantId): Promise<Option<TenantProfile>> {
    return (await this.tenants.findById(tenantId)).map((tenant) => ({ id: tenant.id, slug: tenant.slug, name: tenant.name }));
  }
}
