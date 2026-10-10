import { describe, expect, it } from 'vitest';
import { InMemoryTenantRepository } from '../../../../test/in-memory/in-memory-tenant.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { OTHER_TENANT_ID } from '../../../../test/support/tenant.js';
import { DEFAULT_TENANT_ID, DEFAULT_TENANT_SLUG } from '../../../shared/kernel/default-tenant.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { TenantSlugTakenError } from '../../domain/tenant.errors.js';
import { Tenant } from '../../domain/tenant.js';
import { EnsureDefaultTenant } from '../ensure-default-tenant.js';

describe('EnsureDefaultTenant', () => {
  it('creates the default tenant when it does not exist, active and in the shared location', async () => {
    const tenants = new InMemoryTenantRepository();
    expect(expectOk(await new EnsureDefaultTenant(tenants).execute())).toEqual({ kind: 'CREATED' });
    expect((await tenants.findById(DEFAULT_TENANT_ID)).unwrap().toSnapshot()).toMatchObject({ slug: DEFAULT_TENANT_SLUG, status: 'ACTIVE', location: { kind: 'SHARED' }, version: 1 });
  });

  it('is idempotent: a default tenant that exists is left as it is', async () => {
    const tenants = new InMemoryTenantRepository();
    const ensure = new EnsureDefaultTenant(tenants);
    expectOk(await ensure.execute());
    expect(expectOk(await ensure.execute())).toEqual({ kind: 'ALREADY_PRESENT' });
    expect((await tenants.findById(DEFAULT_TENANT_ID)).unwrap().version).toBe(1);
  });

  it('treats losing the creation race to another replica as already present', async () => {
    const tenants = new InMemoryTenantRepository();
    const racing = Object.assign(Object.create(tenants) as InMemoryTenantRepository, {
      save: async (tenant: Tenant) => {
        await tenants.save(Tenant.createDefault()); // the other replica wins first
        return Err(new ConcurrencyError('Tenant', tenant.id));
      },
    });
    expect(expectOk(await new EnsureDefaultTenant(racing).execute())).toEqual({ kind: 'ALREADY_PRESENT' });
  });

  it('refuses when another tenant holds the default slug (a store written by hand: no factory lets one take it)', async () => {
    const tenants = new InMemoryTenantRepository();
    expectOk(await tenants.save(Tenant.fromSnapshot({ id: OTHER_TENANT_ID, version: 0, slug: DEFAULT_TENANT_SLUG, status: 'ACTIVE', location: { kind: 'SHARED' } })));
    expectErr(await new EnsureDefaultTenant(tenants).execute(), TenantSlugTakenError);
  });
});
