import { describe, expect, it } from 'vitest';
import { TenantContext } from '../../src/shared/infrastructure/tenancy/tenant-context.js';
import type { TenantId } from '../../src/shared/kernel/tenant-id.js';
import { inTestTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from './tenant.js';

describe('inTestTenant', () => {
  const tenants = new TenantContext();
  const probe = { tenant: (): TenantId => tenants.current(), label: 'probe' };

  it('runs a method called outside any tenant inside the test tenant', () => {
    expect(inTestTenant(probe, tenants).tenant()).toBe(TEST_TENANT_ID);
  });

  it('runs a method called in an open request that no guard stamped yet inside the test tenant', () => {
    expect(tenants.open(() => inTestTenant(probe, tenants).tenant())).toBe(TEST_TENANT_ID);
  });

  it('keeps a method called inside another tenant in that tenant', () => {
    expect(tenants.run(OTHER_TENANT_ID, () => inTestTenant(probe, tenants).tenant())).toBe(OTHER_TENANT_ID);
  });

  it('hands over properties that are not methods untouched', () => {
    expect(inTestTenant(probe, tenants).label).toBe('probe');
  });
});
