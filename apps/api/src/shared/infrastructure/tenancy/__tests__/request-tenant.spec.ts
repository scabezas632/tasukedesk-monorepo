import { describe, expect, it } from 'vitest';
import { DEFAULT_TENANT_ID } from '../default-tenant.js';
import { SingleTenantRequestTenant } from '../request-tenant.js';
import { TenantContext, TenantContextError } from '../tenant-context.js';
import { TenantContextMiddleware } from '../tenant-context.middleware.js';

describe('the tenant of a request in single mode', () => {
  it('is the default tenant, stamped on the context the middleware opened, so the rest of the request reads it', () => {
    const tenants = new TenantContext();
    const middleware = new TenantContextMiddleware(tenants);
    let read: string | undefined;
    middleware.use({}, {}, () => {
      expect(() => tenants.current()).toThrow(TenantContextError); // empty until a guard stamps it
      expect(new SingleTenantRequestTenant(tenants).stamp()).toBe(DEFAULT_TENANT_ID);
      read = tenants.current();
    });
    expect(read).toBe(DEFAULT_TENANT_ID);
  });

  it('fails closed when no middleware opened a context: a guard outside a request stamps nothing', () => {
    expect(() => new SingleTenantRequestTenant(new TenantContext()).stamp()).toThrow(TenantContextError);
  });
});
