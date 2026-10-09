import { describe, expect, it } from 'vitest';
import { InMemoryTenantRepository } from '../../../../test/in-memory/in-memory-tenant.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { InvalidTenantDataError, TenantSlugTakenError } from '../../domain/tenant.errors.js';
import { Tenant } from '../../domain/tenant.js';
import { EnsureTenant } from '../ensure-tenant.js';

describe('EnsureTenant', () => {
  it('creates the tenant when it does not exist, active and in the shared location', async () => {
    const tenants = new InMemoryTenantRepository();
    expect(expectOk(await new EnsureTenant(tenants).execute({ id: TEST_TENANT_ID, slug: 'default' }))).toEqual({ kind: 'CREATED' });
    expect((await tenants.findById(TEST_TENANT_ID)).unwrap().toSnapshot()).toMatchObject({ slug: 'default', status: 'ACTIVE', location: { kind: 'SHARED' }, version: 1 });
  });

  it('is idempotent: a tenant that exists is left as it is', async () => {
    const tenants = new InMemoryTenantRepository();
    const ensure = new EnsureTenant(tenants);
    expectOk(await ensure.execute({ id: TEST_TENANT_ID, slug: 'default' }));
    expect(expectOk(await ensure.execute({ id: TEST_TENANT_ID, slug: 'default' }))).toEqual({ kind: 'ALREADY_PRESENT' });
    expect((await tenants.findById(TEST_TENANT_ID)).unwrap().version).toBe(1);
  });

  it('treats losing the creation race to another replica as already present', async () => {
    const tenants = new InMemoryTenantRepository();
    const racing = Object.assign(Object.create(tenants) as InMemoryTenantRepository, {
      save: async (tenant: Tenant) => {
        await tenants.save(expectOk(Tenant.create({ id: tenant.id, slug: tenant.slug }))); // the other replica wins first
        return Err(new ConcurrencyError('Tenant', tenant.id));
      },
    });
    expect(expectOk(await new EnsureTenant(racing).execute({ id: TEST_TENANT_ID, slug: 'default' }))).toEqual({ kind: 'ALREADY_PRESENT' });
  });

  it('refuses a slug another tenant has', async () => {
    const tenants = new InMemoryTenantRepository();
    expectOk(await tenants.save(expectOk(Tenant.create({ id: OTHER_TENANT_ID, slug: 'default' }))));
    expectErr(await new EnsureTenant(tenants).execute({ id: TEST_TENANT_ID, slug: 'default' }), TenantSlugTakenError);
  });

  it('refuses invalid data and writes nothing', async () => {
    const tenants = new InMemoryTenantRepository();
    expectErr(await new EnsureTenant(tenants).execute({ id: TEST_TENANT_ID, slug: 'www' }), InvalidTenantDataError);
    expect((await tenants.findById(TEST_TENANT_ID)).isNone()).toBe(true);
  });
});
