import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { InvalidTenantDataError, TenantSlugTakenError } from '../domain/tenant.errors.js';
import { Tenant } from '../domain/tenant.js';
import type { TenantRepository } from '../domain/tenant.repository.js';

export interface EnsureTenantCommand {
  readonly id: TenantId;
  readonly slug: string;
}

export type EnsureTenantOutcome = { readonly kind: 'CREATED' } | { readonly kind: 'ALREADY_PRESENT' };
export type EnsureTenantError = InvalidTenantDataError | TenantSlugTakenError;

/**
 * Makes sure a tenant exists (ADR-0030): the seeder of the default tenant runs it on every boot of every replica, so it is idempotent and a replica
 * that loses the creation race to another reads that as "already present". A tenant that exists is never changed here.
 */
export class EnsureTenant {
  constructor(private readonly tenants: TenantRepository) {}

  async execute(command: EnsureTenantCommand): Promise<Result<EnsureTenantOutcome, EnsureTenantError>> {
    if ((await this.tenants.findById(command.id)).isSome()) return Ok({ kind: 'ALREADY_PRESENT' });
    const created = Tenant.create({ id: command.id, slug: command.slug });
    if (created.isErr()) return created;
    const saved = await this.tenants.save(created.unwrap());
    if (saved.isOk()) return Ok({ kind: 'CREATED' });
    const error = saved.unwrapErr();
    return error instanceof ConcurrencyError ? Ok({ kind: 'ALREADY_PRESENT' }) : Err(error); // a version-0 save that conflicts lost to a creation of the same id
  }
}
