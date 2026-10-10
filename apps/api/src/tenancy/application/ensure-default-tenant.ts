import { DEFAULT_TENANT_ID } from '../../shared/kernel/default-tenant.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { InvalidTenantDataError, TenantSlugTakenError } from '../domain/tenant.errors.js';
import { Tenant } from '../domain/tenant.js';
import type { TenantRepository } from '../domain/tenant.repository.js';

export type EnsureDefaultTenantOutcome = { readonly kind: 'CREATED' } | { readonly kind: 'ALREADY_PRESENT' };

/**
 * Makes sure the default tenant of single mode exists (ADR-0030): its seeder runs it on every boot of every replica, so it is idempotent and a
 * replica that loses the creation race to another reads that as "already present". It creates nothing but the default tenant, through its own
 * factory; tenants of the operator are created elsewhere, under the reserved subdomains. A tenant that exists is never changed here.
 */
export class EnsureDefaultTenant {
  constructor(
    private readonly tenants: TenantRepository,
    /** The name it is created with (`TENANT_DEFAULT_NAME`, validated at boot): a default tenant that exists keeps its own. */
    private readonly name: string,
  ) {}

  async execute(): Promise<Result<EnsureDefaultTenantOutcome, TenantSlugTakenError | InvalidTenantDataError>> {
    if ((await this.tenants.findById(DEFAULT_TENANT_ID)).isSome()) return Ok({ kind: 'ALREADY_PRESENT' });
    const created = Tenant.createDefault(this.name);
    if (created.isErr()) return created;
    const saved = await this.tenants.save(created.unwrap());
    if (saved.isOk()) return Ok({ kind: 'CREATED' });
    const error = saved.unwrapErr();
    return error instanceof ConcurrencyError ? Ok({ kind: 'ALREADY_PRESENT' }) : Err(error); // a version-0 save that conflicts lost to a creation of the same id
  }
}
