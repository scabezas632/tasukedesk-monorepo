import { describe, expect, it } from 'vitest';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { TenantContext, TenantContextError } from '../tenant-context.js';

/** Lets other work interleave, as a request does at every await. */
const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('TenantContext', () => {
  it('fails closed: reading the tenant outside any request, run or seeder throws', () => {
    expect(() => new TenantContext().current()).toThrow(TenantContextError);
  });

  it('fails closed: a request whose guard has not stamped a tenant yet has none to read', () => {
    const tenants = new TenantContext();
    tenants.open(() => {
      expect(() => tenants.current()).toThrow(TenantContextError);
    });
  });

  it('keeps the tenant a guard stamped for the rest of the request, across awaits', async () => {
    const tenants = new TenantContext();
    await tenants.open(async () => {
      tenants.set(TEST_TENANT_ID);
      await tick();
      expect(tenants.current()).toBe(TEST_TENANT_ID);
    });
  });

  it('is write-once: stamping the same tenant again is fine, another one throws and changes nothing', () => {
    const tenants = new TenantContext();
    tenants.open(() => {
      tenants.set(TEST_TENANT_ID);
      tenants.set(TEST_TENANT_ID); // a guard that composes another (CallerGuard) may stamp twice
      expect(() => tenants.set(OTHER_TENANT_ID)).toThrow(TenantContextError);
      expect(tenants.current()).toBe(TEST_TENANT_ID);
    });
  });

  it('refuses a stamp outside a request: there is no holder to fill', () => {
    expect(() => new TenantContext().set(TEST_TENANT_ID)).toThrow(TenantContextError);
  });

  it('never lets two concurrent requests see each other’s tenant', async () => {
    const tenants = new TenantContext();
    const seen: string[] = [];
    const request = (tenant: typeof TEST_TENANT_ID) =>
      tenants.open(async () => {
        await tick();
        tenants.set(tenant);
        await tick();
        seen.push(tenants.current());
      });
    await Promise.all([request(TEST_TENANT_ID), request(OTHER_TENANT_ID)]);
    expect(seen.sort()).toEqual([TEST_TENANT_ID, OTHER_TENANT_ID].sort());
  });

  it('runs work inside a given tenant (dispatcher, seeders, tests), which is already stamped and cannot be changed', async () => {
    const tenants = new TenantContext();
    const result = await tenants.run(OTHER_TENANT_ID, async () => {
      await tick();
      expect(() => tenants.set(TEST_TENANT_ID)).toThrow(TenantContextError);
      return tenants.current();
    });
    expect(result).toBe(OTHER_TENANT_ID);
    expect(() => tenants.current()).toThrow(TenantContextError); // nothing leaks out of the run
  });

  it('gives a nested run its own tenant and restores the outer one after it', () => {
    const tenants = new TenantContext();
    tenants.run(TEST_TENANT_ID, () => {
      tenants.run(OTHER_TENANT_ID, () => expect(tenants.current()).toBe(OTHER_TENANT_ID));
      expect(tenants.current()).toBe(TEST_TENANT_ID);
    });
  });
});
