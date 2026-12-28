import { describe, expect, it, vi } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { None, Some } from '../../../shared/kernel/result.js';
import { InstallationStatusPageLinks } from '../status-page-links.js';

/** ADR-0173 §8, ADR-0170 §8: where the public status pages answer. */
describe('InstallationStatusPageLinks', () => {
  const findById = vi.fn(() => Promise.resolve(Some({ slug: 'acme' })));
  const base = (over: Partial<ConstructorParameters<typeof InstallationStatusPageLinks>[0]>) =>
    new InstallationStatusPageLinks({ customersUrl: undefined, apiUrl: undefined, hosted: false, tenants: { findById }, ...over }).baseOf(TEST_TENANT_ID);

  it('is the address for the customers, that of the installation in its place, and this machine without any', async () => {
    const [customersUrl, apiUrl] = ['https://status.example.com', 'https://desk.example.com/api'];
    expect(await base({ customersUrl, apiUrl })).toBe('https://status.example.com/v1/public/status/');
    expect(await base({ apiUrl })).toBe('https://desk.example.com/api/v1/public/status/');
    expect(await base({})).toBe('http://localhost:3000/v1/public/status/');
    expect(findById).not.toHaveBeenCalled();
  });

  it('says whose they are where several organizations share the installation', async () => {
    expect(await base({ apiUrl: 'https://desk.example.com', hosted: true })).toBe('https://desk.example.com/v1/public/status/acme/');
  });

  it('has no address for an organization that does not exist', async () => {
    await expect(base({ hosted: true, tenants: { findById: () => Promise.resolve(None) } })).rejects.toThrow('organization');
  });
});
