import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import type { TenantId } from '../../src/shared/kernel/tenant-id.js';
import { TenantSlugTakenError } from '../../src/tenancy/domain/tenant.errors.js';
import { Tenant } from '../../src/tenancy/domain/tenant.js';
import type { TenantSnapshot } from '../../src/tenancy/domain/tenant.js';
import type { TenantRepository } from '../../src/tenancy/domain/tenant.repository.js';

/** Same contract as the Mongo repository, including the unique slug. */
export class InMemoryTenantRepository implements TenantRepository {
  private readonly rows = new Map<string, TenantSnapshot>();

  findById(id: TenantId): Promise<Option<Tenant>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(Tenant.fromSnapshot(row)));
  }

  findBySlug(slug: string): Promise<Option<Tenant>> {
    const row = [...this.rows.values()].find((candidate) => candidate.slug === slug);
    return Promise.resolve(row === undefined ? None : Some(Tenant.fromSnapshot(row)));
  }

  save(tenant: Tenant): Promise<Result<void, ConcurrencyError | TenantSlugTakenError>> {
    const snapshot = tenant.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Tenant', snapshot.id)));
    if ([...this.rows.values()].some((row) => row.id !== snapshot.id && row.slug === snapshot.slug)) return Promise.resolve(Err(new TenantSlugTakenError()));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    return Promise.resolve(Ok(undefined));
  }

  clear(): void {
    this.rows.clear();
  }
}
