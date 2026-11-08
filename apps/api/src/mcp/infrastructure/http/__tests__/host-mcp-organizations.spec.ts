import { describe, expect, it } from 'vitest';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import type { Option } from '../../../../shared/kernel/result.js';
import type { TenantId } from '../../../../shared/kernel/tenant-id.js';
import { HostMcpOrganizations } from '../host-mcp-organizations.js';

const stamped: string[] = [];
const organizations = { stamp: (slug: string): Promise<Option<TenantId>> => (stamped.push(slug), Promise.resolve(slug === 'acme' ? Some(OTHER_TENANT_ID) : None)) };
const single = { stamp: (): Option<TenantId> => Some(TEST_TENANT_ID) };

describe('HostMcpOrganizations (ADR-0103 §9)', () => {
  it('single mode: the default organization at PUBLIC_URL, whatever the Host says (never copied)', async () => {
    const resolver = new HostMcpOrganizations({ mode: 'single', publicUrl: 'https://desk.example.com' }, organizations, single);
    expect((await resolver.ofHost('evil.example.com')).unwrap()).toEqual({ tenantId: TEST_TENANT_ID, origin: 'https://desk.example.com' });
  });

  it('single mode without PUBLIC_URL: no authorization server', async () => {
    expect((await new HostMcpOrganizations({ mode: 'single' }, organizations, single).ofHost('desk.example.com')).isNone()).toBe(true);
  });

  it('hosted mode: the slug of the subdomain of the panel base, with the origin built from the configuration', async () => {
    const resolver = new HostMcpOrganizations({ mode: 'hosted', panelBaseUrl: 'https://desk.example.com' }, organizations, single);
    expect((await resolver.ofHost('ACME.desk.example.com')).unwrap()).toEqual({ tenantId: OTHER_TENANT_ID, origin: 'https://acme.desk.example.com' });
  });

  it.each([
    ['an organization nobody has', 'nobody.desk.example.com'],
    ['the base itself', 'desk.example.com'],
    ['a deeper subdomain', 'a.acme.desk.example.com'],
    ['another domain', 'acme.evil.example.com'],
    ['a look-alike suffix', 'acme.xdesk.example.com'],
    ['no host', undefined],
    ['the base port missing', 'acme.desk.example.com:8443'],
  ])('hosted mode: %s is no organization', async (_, host) => {
    const resolver = new HostMcpOrganizations({ mode: 'hosted', panelBaseUrl: 'https://desk.example.com' }, organizations, single);
    expect((await resolver.ofHost(host)).isNone()).toBe(true);
  });

  it('hosted mode with a port in the base: the subdomain must carry the same port', async () => {
    const resolver = new HostMcpOrganizations({ mode: 'hosted', panelBaseUrl: 'http://localhost:3001' }, organizations, single);
    expect((await resolver.ofHost('acme.localhost:3001')).unwrap().origin).toBe('http://acme.localhost:3001');
  });
});
