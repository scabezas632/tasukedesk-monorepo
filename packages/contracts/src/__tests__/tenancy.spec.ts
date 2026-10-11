import { describe, expect, it } from 'vitest';
import { publicTenantSchema } from '../tenancy.js';

describe('publicTenantSchema (S9)', () => {
  it('keeps the slug and the name only: anything else of the organization is stripped', () => {
    expect(publicTenantSchema.parse({ slug: 'acme', name: 'Acme Corp', id: '00000000-0000-7000-a000-0000000000d1', status: 'SUSPENDED' })).toEqual({ slug: 'acme', name: 'Acme Corp' });
  });

  it.each([[{ slug: 'acme' }], [{ name: 'Acme Corp' }], [{ slug: 1, name: 'Acme' }]])('refuses %j', (value) => {
    expect(publicTenantSchema.safeParse(value).success).toBe(false);
  });
});
