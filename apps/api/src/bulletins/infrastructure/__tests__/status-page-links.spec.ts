import { describe, expect, it, vi } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { None, Some } from '../../../shared/kernel/result.js';
import { InstallationStatusPageLinks } from '../status-page-links.js';

/** ADR-0173 §8, ADR-0170 §8: where the public status pages answer. */
describe('InstallationStatusPageLinks', () => {
  const findById = vi.fn(() => Promise.resolve(Some({ slug: 'acme' })));
  const links = (over: Partial<ConstructorParameters<typeof InstallationStatusPageLinks>[0]>) =>
    new InstallationStatusPageLinks({ customersUrl: undefined, apiUrl: undefined, domains: [], hosted: false, tenants: { findById }, ...over });
  const base = (over: Parameters<typeof links>[0]) => links(over).baseOf(TEST_TENANT_ID, null);

  it('is the address for the customers, that of the installation in its place, and this machine without any', async () => {
    const [customersUrl, apiUrl] = ['https://status.example.com', 'https://desk.example.com/api'];
    expect(await base({ customersUrl, apiUrl })).toBe('https://status.example.com/v1/public/status/');
    expect(await base({ apiUrl })).toBe('https://desk.example.com/api/v1/public/status/');
    expect(await base({})).toBe('http://localhost:3000/v1/public/status/');
    expect(findById).not.toHaveBeenCalled();
  });

  it('is each one of the domains that the installation has for them, with its port', async () => {
    const there = links({ apiUrl: 'https://desk.example.com', domains: [{ name: 'status.example.com', url: 'https://status.example.com' }, { name: 'status.example.org', url: 'https://status.example.org:8443' }] });
    expect(there.domains).toEqual(['status.example.com', 'status.example.org']);
    expect(await Promise.all(there.domains.map((domain) => there.baseOf(TEST_TENANT_ID, domain)))).toEqual(['https://status.example.com/', 'https://status.example.org:8443/']);
    expect(await there.baseOf(TEST_TENANT_ID, null)).toBe('https://desk.example.com/v1/public/status/');
    await expect(there.baseOf(TEST_TENANT_ID, 'status.example.net')).rejects.toThrow('domain');
  });

  it('says whose they are where several organizations share the installation', async () => {
    expect(await base({ apiUrl: 'https://desk.example.com', hosted: true })).toBe('https://desk.example.com/v1/public/status/acme/');
  });

  it('has no address for an organization that does not exist', async () => {
    await expect(base({ hosted: true, tenants: { findById: () => Promise.resolve(None) } })).rejects.toThrow('organization');
  });
});
