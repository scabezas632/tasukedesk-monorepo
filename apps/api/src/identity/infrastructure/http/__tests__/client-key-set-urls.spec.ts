import { describe, expect, it } from 'vitest';
import { None, Some } from '../../../../shared/kernel/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { ClientKeySetUrls } from '../client-key-set-urls.js';

const tenants = (slug: string | undefined) => ({ findById: () => Promise.resolve(slug === undefined ? None : Some({ slug })) });

/** F65: the public URL of a provider's client key set, what its administrator registers at the provider, said by the API itself. */
describe('ClientKeySetUrls (F65)', () => {
  it('builds the key set URL from the public URL of the API, the organization\'s slug and the provider\'s', async () => {
    const urls = new ClientKeySetUrls({ publicUrl: 'https://api.desk.example.com' }, tenants('acme'));
    expect((await urls.forTenant(TEST_TENANT_ID))?.('acme-okta')).toBe('https://api.desk.example.com/v1/auth/oidc/acme/acme-okta/jwks');
  });

  it('says nothing without a public URL configured, or for an organization it cannot find', async () => {
    expect(await new ClientKeySetUrls({}, tenants('acme')).forTenant(TEST_TENANT_ID)).toBeUndefined();
    expect(await new ClientKeySetUrls({ publicUrl: 'https://api.desk.example.com' }, tenants(undefined)).forTenant(TEST_TENANT_ID)).toBeUndefined();
  });
});
