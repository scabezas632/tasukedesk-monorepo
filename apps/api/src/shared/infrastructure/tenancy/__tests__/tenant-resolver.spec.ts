import { describe, expect, it } from 'vitest';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { None, Some } from '../../../kernel/result.js';
import type { Option } from '../../../kernel/result.js';
import { TenantId } from '../../../kernel/tenant-id.js';
import type { TenantDirectoryReader } from '../../directory/global-directory.js';
import { TenantContext, TenantContextError } from '../tenant-context.js';
import { TenantResolver } from '../tenant-resolver.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const HASH = 'ab'.repeat(32);
/** A SUSPENDED tenant (Q4), with a product, an API key and a panel session of its own. */
const SUSPENDED = TenantId('00000000-0000-7000-a000-0000000000c9');
const SUSPENDED_PRODUCT = '00000000-0000-7000-8000-0000000000a2';
const SUSPENDED_HASH = 'ef'.repeat(32);
const PAT_HASH = '12'.repeat(32);
const SUSPENDED_PAT_HASH = '34'.repeat(32);
const MONITORING_HASH = '56'.repeat(32);
const SUSPENDED_MONITORING_HASH = '78'.repeat(32);
const GROUP = '00000000-0000-7000-8000-0000000000a3';
const SUSPENDED_GROUP = '00000000-0000-7000-8000-0000000000a4';

/** A directory that knows one product, one group and one key of OTHER_TENANT_ID (ACTIVE) and of SUSPENDED, and those tenants only. */
const directory: TenantDirectoryReader = {
  tenantOfProduct: (productId): Promise<Option<TenantId>> =>
    Promise.resolve(productId === PRODUCT ? Some(OTHER_TENANT_ID) : productId === SUSPENDED_PRODUCT ? Some(SUSPENDED) : None),
  tenantOfGroup: (groupId): Promise<Option<TenantId>> => Promise.resolve(groupId === GROUP ? Some(OTHER_TENANT_ID) : groupId === SUSPENDED_GROUP ? Some(SUSPENDED) : None),
  tenantOfApiKey: (hash): Promise<Option<TenantId>> => Promise.resolve(hash === HASH ? Some(OTHER_TENANT_ID) : hash === SUSPENDED_HASH ? Some(SUSPENDED) : None),
  tenantOfPersonalAccessToken: (hash): Promise<Option<TenantId>> => Promise.resolve(hash === PAT_HASH ? Some(OTHER_TENANT_ID) : hash === SUSPENDED_PAT_HASH ? Some(SUSPENDED) : None),
  tenantOfMonitoringKey: (hash): Promise<Option<TenantId>> => Promise.resolve(hash === MONITORING_HASH ? Some(OTHER_TENANT_ID) : hash === SUSPENDED_MONITORING_HASH ? Some(SUSPENDED) : None),
  statusOfTenant: (tenantId) => Promise.resolve(tenantId === OTHER_TENANT_ID ? Some('ACTIVE' as const) : tenantId === SUSPENDED ? Some('SUSPENDED' as const) : None),
  tenantOfSessionToken: (hash): Promise<Option<TenantId>> => Promise.resolve(hash === HASH ? Some(OTHER_TENANT_ID) : hash === SUSPENDED_HASH ? Some(SUSPENDED) : None),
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
    ['a group key (ADR-0116 §2)', (r: TenantResolver) => r.stampFromGroup(GROUP)],
    ['an API key (by the hash of its secret)', (r: TenantResolver) => r.stampFromApiKey(HASH)],
    ['a personal access token (ADR-0131 §2: by the hash of its secret)', (r: TenantResolver) => r.stampFromPersonalAccessToken(PAT_HASH)],
    ['the key of a monitoring tool (ADR-0173 §6: by the hash of its secret)', (r: TenantResolver) => r.stampFromMonitoringKey(MONITORING_HASH)],
    ['a sign-in that names its organization (ADR-0046 §8)', (r: TenantResolver) => r.stampFromTenantSlug('acme')],
    ['the return of an OIDC sign-in (by the tenant of its attempt, ADR-0046 §3)', (r: TenantResolver) => r.stampFromSignInAttempt(OTHER_TENANT_ID)],
    ['a public link (by the tenant it names, ADR-0170 §7)', (r: TenantResolver) => r.stampFromPublicLink(OTHER_TENANT_ID)],
  ])('answers and stamps the tenant the directory holds for %s', async (_, ask) => {
    const { result, stamped } = await resolve((resolver) => ask(resolver));
    expect(result.unwrap()).toBe(OTHER_TENANT_ID);
    expect(stamped).toBe(OTHER_TENANT_ID);
  });

  it.each([
    ['an unknown product key', (r: TenantResolver) => r.stampFromProduct('00000000-0000-7000-8000-0000000000ff')],
    ['an unknown API key', (r: TenantResolver) => r.stampFromApiKey('cd'.repeat(32))],
    ['an unknown group key', (r: TenantResolver) => r.stampFromGroup('00000000-0000-7000-8000-0000000000fe')],
    ['a product key that names a group (the kinds never stand for each other)', (r: TenantResolver) => r.stampFromProduct(GROUP)],
    ['a group key that names a product', (r: TenantResolver) => r.stampFromGroup(PRODUCT)],
    ['a group key of a suspended tenant (Q4)', (r: TenantResolver) => r.stampFromGroup(SUSPENDED_GROUP)],
    ['a product key of a suspended tenant (Q4: its customers get the generic 401)', (r: TenantResolver) => r.stampFromProduct(SUSPENDED_PRODUCT)],
    ['an unknown personal access token', (r: TenantResolver) => r.stampFromPersonalAccessToken('cd'.repeat(32))],
    ['a personal access token whose hash is an API key\'s (the kinds never stand for each other)', (r: TenantResolver) => r.stampFromPersonalAccessToken(HASH)],
    ['an API key whose hash is a personal access token\'s', (r: TenantResolver) => r.stampFromApiKey(PAT_HASH)],
    ['a personal access token of a suspended tenant (Q4)', (r: TenantResolver) => r.stampFromPersonalAccessToken(SUSPENDED_PAT_HASH)],
    ['an API key of a suspended tenant (Q4)', (r: TenantResolver) => r.stampFromApiKey(SUSPENDED_HASH)],
    ['an unknown key of a monitoring tool', (r: TenantResolver) => r.stampFromMonitoringKey('cd'.repeat(32))],
    ['a key of a monitoring tool whose hash is an API key\'s', (r: TenantResolver) => r.stampFromMonitoringKey(HASH)],
    ['an API key whose hash is a monitoring tool\'s', (r: TenantResolver) => r.stampFromApiKey(MONITORING_HASH)],
    ['a key of a monitoring tool of a suspended tenant (Q4)', (r: TenantResolver) => r.stampFromMonitoringKey(SUSPENDED_MONITORING_HASH)],
    ['the return of an OIDC sign-in whose tenant was suspended since it started', (r: TenantResolver) => r.stampFromSignInAttempt(SUSPENDED)],
    ['a public link of a suspended tenant (Q4)', (r: TenantResolver) => r.stampFromPublicLink(SUSPENDED)],
    ['a public link that names a tenant the directory does not hold', (r: TenantResolver) => r.stampFromPublicLink(TEST_TENANT_ID)],
    ['a sign-in that names an organization the directory does not know', (r: TenantResolver) => r.stampFromTenantSlug('globex')],
    ['the return of an OIDC sign-in whose tenant the directory no longer holds', (r: TenantResolver) => r.stampFromSignInAttempt(TEST_TENANT_ID)],
  ])('answers none and stamps nothing for %s', async (_, ask) => {
    const { result, stamped } = await resolve((resolver) => ask(resolver));
    expect(result.isNone()).toBe(true);
    expect(stamped).toBeUndefined();
  });

  describe.each([
    ['an agent token (by the tenant it names)', (r: TenantResolver, tenant: TenantId, hash: string) => (void hash, r.stampFromAgentToken(tenant))],
    ['a refresh token (by the session that holds it)', (r: TenantResolver, tenant: TenantId, hash: string) => (void tenant, r.stampFromSessionToken(hash))],
  ])('the standing of the tenant of %s (F17, Q4)', (_, ask) => {
    it('answers and stamps an ACTIVE tenant', async () => {
      const { result, stamped } = await resolve((resolver) => ask(resolver, OTHER_TENANT_ID, HASH));
      expect(result).toEqual({ kind: 'ACTIVE', tenantId: OTHER_TENANT_ID });
      expect(stamped).toBe(OTHER_TENANT_ID);
    });

    it('answers a SUSPENDED tenant without stamping it: none of its data is read', async () => {
      const { result, stamped } = await resolve((resolver) => ask(resolver, SUSPENDED, SUSPENDED_HASH));
      expect(result).toEqual({ kind: 'SUSPENDED' });
      expect(stamped).toBeUndefined();
    });

    it('answers UNKNOWN and stamps nothing for a tenant or a session the directory does not hold', async () => {
      const { result, stamped } = await resolve((resolver) => ask(resolver, TEST_TENANT_ID, 'cd'.repeat(32)));
      expect(result).toEqual({ kind: 'UNKNOWN' });
      expect(stamped).toBeUndefined();
    });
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
