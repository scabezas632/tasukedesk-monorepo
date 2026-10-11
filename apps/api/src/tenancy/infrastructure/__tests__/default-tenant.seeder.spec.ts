import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryTenantRepository } from '../../../../test/in-memory/in-memory-tenant.repository.js';
import { DEFAULT_TENANT_ID, DEFAULT_TENANT_SLUG } from '../../../shared/infrastructure/tenancy/default-tenant.js';
import { Err } from '../../../shared/kernel/result.js';
import { EnsureDefaultTenant } from '../../application/ensure-default-tenant.js';
import { TenantSlugTakenError } from '../../domain/tenant.errors.js';
import { DefaultTenantSeeder } from '../default-tenant.seeder.js';
import { TenancyMode } from '../../../shared/infrastructure/tenancy/tenancy.config.js';

describe('DefaultTenantSeeder', () => {
  let lines: string[];
  beforeEach(() => {
    lines = [];
    for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(Logger.prototype, level).mockImplementation((message: unknown) => void lines.push(String(message)));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates the default tenant on boot, with its fixed id and slug', async () => {
    const tenants = new InMemoryTenantRepository();
    await new DefaultTenantSeeder(new EnsureDefaultTenant(tenants, 'Default organization')).onApplicationBootstrap();
    expect((await tenants.findById(DEFAULT_TENANT_ID)).unwrap().slug).toBe(DEFAULT_TENANT_SLUG);
    expect(lines).toEqual([`default_tenant_created tenantId=${DEFAULT_TENANT_ID}`]);
  });

  it('seeds once however many times it is asked (its own hook and the seeders that need it first)', async () => {
    const ensure = new EnsureDefaultTenant(new InMemoryTenantRepository(), 'Default organization');
    const spy = vi.spyOn(ensure, 'execute');
    const seeder = new DefaultTenantSeeder(ensure);
    await Promise.all([seeder.seed(), seeder.onApplicationBootstrap(), seeder.seed()]);
    expect(spy).toHaveBeenCalledOnce();
  });

  it('logs a tenant that already exists and leaves it alone', async () => {
    const tenants = new InMemoryTenantRepository();
    await new DefaultTenantSeeder(new EnsureDefaultTenant(tenants, 'Default organization')).seed();
    lines.length = 0;
    await new DefaultTenantSeeder(new EnsureDefaultTenant(tenants, 'Default organization')).seed();
    expect(lines).toEqual(['default_tenant_already_present']);
  });

  it('fails the boot when the default tenant cannot be created, logging the code only', async () => {
    const ensure = { execute: () => Promise.resolve(Err(new TenantSlugTakenError())) } as unknown as EnsureDefaultTenant;
    await expect(new DefaultTenantSeeder(ensure).seed()).rejects.toBeInstanceOf(TenantSlugTakenError);
    expect(lines).toEqual(['default_tenant_failed code=TENANT_SLUG_TAKEN']);
  });

  it('creates no tenant in hosted mode (S9): there is no default organization there', async () => {
    const tenants = new InMemoryTenantRepository();
    const ensure = new EnsureDefaultTenant(tenants, 'Default organization');
    const spy = vi.spyOn(ensure, 'execute');
    await new DefaultTenantSeeder(ensure, TenancyMode.HOSTED).onApplicationBootstrap();
    expect(spy).not.toHaveBeenCalled();
    expect((await tenants.findById(DEFAULT_TENANT_ID)).isNone()).toBe(true);
  });
});
