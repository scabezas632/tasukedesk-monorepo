import { describe, expect, it } from 'vitest';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { None, Some } from '../../../kernel/result.js';
import type { Option } from '../../../kernel/result.js';
import type { TenantId } from '../../../kernel/tenant-id.js';
import type { TenantDirectoryReader } from '../../directory/global-directory.js';
import { TenantContext, TenantContextError } from '../tenant-context.js';
import { TenantResolver } from '../tenant-resolver.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const HASH = 'ab'.repeat(32);

/** A directory that knows one product and one key of OTHER_TENANT_ID, and that tenant only. */
const directory: TenantDirectoryReader = {
  tenantOfProduct: (productId): Promise<Option<TenantId>> => Promise.resolve(productId === PRODUCT ? Some(OTHER_TENANT_ID) : None),
  tenantOfApiKey: (hash): Promise<Option<TenantId>> => Promise.resolve(hash === HASH ? Some(OTHER_TENANT_ID) : None),
  isTenant: (tenantId) => Promise.resolve(tenantId === OTHER_TENANT_ID),
  tenantOfSessionToken: (hash): Promise<Option<TenantId>> => Promise.resolve(hash === HASH ? Some(OTHER_TENANT_ID) : None),
  tenantOfSlug: (slug): Promise<Option<TenantId>> => Promise.resolve(slug === 'acme' ? Some(OTHER_TENANT_ID) : None),
};

describe('TenantResolver (ADR-0030 §3: a request belongs to the tenant of the key it brings)', () => {
  const resolve = async <T>(work: (resolver: TenantResolver, tenants: TenantContext) => Promise<T>): Promise<{ result: T; stamped: TenantId | undefined }> => {
    const tenants = new TenantContext();
    return tenants.open(async () => {
      const result = await work(new TenantResolver(tenants, directory), tenants);
      let stamped: TenantId | undefined;
      try {
        stamped = tenants.current();
      } catch (error) {
        if (!(error instanceof TenantContextError)) throw error;
      }
      return { result, stamped };
    });
  };

  it.each([
    ['a product key', (r: TenantResolver) => r.stampFromProduct(PRODUCT)],
    ['an API key (by the hash of its secret)', (r: TenantResolver) => r.stampFromApiKey(HASH)],
    ['an agent token (by the tenant it names)', (r: TenantResolver) => r.stampFromAgentToken(OTHER_TENANT_ID)],
    ['a refresh token (by the session that holds it)', (r: TenantResolver) => r.stampFromSessionToken(HASH)],
    ['a sign-in that names its organization (ADR-0046 §8)', (r: TenantResolver) => r.stampFromTenantSlug('acme')],
    ['the return of an OIDC sign-in (by the tenant of its attempt, ADR-0046 §3)', (r: TenantResolver) => r.stampFromSignInAttempt(OTHER_TENANT_ID)],
  ])('answers and stamps the tenant the directory holds for %s', async (_, ask) => {
    const { result, stamped } = await resolve((resolver) => ask(resolver));
    expect(result.unwrap()).toBe(OTHER_TENANT_ID);
    expect(stamped).toBe(OTHER_TENANT_ID);
  });

  it.each([
    ['an unknown product key', (r: TenantResolver) => r.stampFromProduct('00000000-0000-7000-8000-0000000000ff')],
    ['an unknown API key', (r: TenantResolver) => r.stampFromApiKey('cd'.repeat(32))],
    ['an agent token that names a tenant the directory does not hold', (r: TenantResolver) => r.stampFromAgentToken(TEST_TENANT_ID)],
    ['a refresh token no session holds', (r: TenantResolver) => r.stampFromSessionToken('cd'.repeat(32))],
    ['a sign-in that names an organization the directory does not know', (r: TenantResolver) => r.stampFromTenantSlug('globex')],
    ['the return of an OIDC sign-in whose tenant the directory no longer holds', (r: TenantResolver) => r.stampFromSignInAttempt(TEST_TENANT_ID)],
  ])('answers none and stamps nothing for %s', async (_, ask) => {
    const { result, stamped } = await resolve((resolver) => ask(resolver));
    expect(result.isNone()).toBe(true);
    expect(stamped).toBeUndefined();
  });

  it('never moves a request to a second tenant: the stamp is write-once', async () => {
    await expect(
      resolve(async (resolver, tenants) => {
        tenants.set(TEST_TENANT_ID);
        return resolver.stampFromProduct(PRODUCT);
      }),
    ).rejects.toThrow(TenantContextError);
  });
});
