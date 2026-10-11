import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { AgentIdentityProvider } from '../agent-identity-provider.js';
import { ClientKeyInUseError } from '../identity-provider.errors.js';
import { CLIENT_JWKS_MAX_AGE_SECONDS, CLIENT_KEY_PUBLISH_GRACE_SECONDS, clientKeySchedule, NO_JIT, signingClientKey } from '../oidc-settings.js';
import type { ClientKey, UnpublishedClientKey } from '../oidc-settings.js';

const ISSUER = 'https://login.acme.example.com';
const key = (kid: string, createdAt: Date): UnpublishedClientKey => ({ kid, publicJwk: { kty: 'RSA', n: kid, e: 'AQAB', kid, alg: 'RS256', use: 'sig' }, privateKey: `sealed-${kid}` as SealedSecret, createdAt });

/**
 * F50: identity providers cache Tasuke's client key set (Tasuke says max-age=300; Okta and Keycloak cache too). A rotated key is published at once but signs only after a
 * publish grace of at least twice that max-age, measured from when it was published with the injected clock; until then the previous key keeps signing.
 */
describe('staged rotation of client keys (F50)', () => {
  let clock: FakeClock;
  let contexts: DefaultDomainContextFactory;
  beforeEach(() => {
    clock = new FakeClock(TTL_SAFE_EPOCH);
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  });
  const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const aProvider = (): AgentIdentityProvider =>
    expectOk(AgentIdentityProvider.createOidc({
      kind: 'OIDC', slug: 'acme-okta', displayName: 'Acme', issuer: ISSUER, clientId: 'tasuke', credentials: { method: 'private_key_jwt', keys: [key('k1', clock.now())] },
      redirectUris: ['https://acme.desk.example.com/cb'], allowedDomains: [], jit: NO_JIT,
      endpoints: { authorizationEndpoint: `${ISSUER}/a`, tokenEndpoint: `${ISSUER}/t`, jwksUri: `${ISSUER}/k` },
    }, ctx()));
  const keysOf = (provider: AgentIdentityProvider): readonly ClientKey[] => {
    const credentials = provider.oidc()?.credentials;
    return credentials?.method === 'private_key_jwt' ? credentials.keys : [];
  };

  it('derives the grace from the max-age the key set is served with: at least twice it', () => {
    expect(CLIENT_KEY_PUBLISH_GRACE_SECONDS).toBe(2 * CLIENT_JWKS_MAX_AGE_SECONDS);
  });

  it('signs with the first key at once: nobody cached anything of the provider yet', () => {
    const provider = aProvider();
    expect(signingClientKey(keysOf(provider), clock.now())?.kid).toBe('k1');
  });

  it('publishes a rotated key at once but signs with it only after the grace, measured from its publication', () => {
    const provider = aProvider();
    clock.advance({ seconds: 3600 });
    expectOk(provider.addClientKey(key('k2', new Date(clock.now().getTime() - 60_000)), ctx())); // generated a minute before it was published
    expect(provider.publishedClientKeys().map((published) => published['kid'])).toEqual(['k2', 'k1']);
    expect(keysOf(provider)[0]?.publishedAt).toEqual(clock.now());
    clock.advance({ seconds: CLIENT_KEY_PUBLISH_GRACE_SECONDS - 1 });
    expect(signingClientKey(keysOf(provider), clock.now())?.kid).toBe('k1');
    clock.advance({ seconds: 1 });
    expect(signingClientKey(keysOf(provider), clock.now())?.kid).toBe('k2');
  });

  // F64: what the panel shows of each key: when it starts signing and whether it is the one signing now, by the same rule the assertions are signed with.
  it('says when each key starts signing and which one signs now', () => {
    const provider = aProvider();
    const first = clock.now();
    clock.advance({ seconds: 3600 });
    const published = clock.now();
    expectOk(provider.addClientKey(key('k2', published), ctx()));
    const signsAt = new Date(published.getTime() + CLIENT_KEY_PUBLISH_GRACE_SECONDS * 1000);
    expect(clientKeySchedule(keysOf(provider), clock.now())).toEqual([
      { kid: 'k2', signsFrom: signsAt, signing: false },
      { kid: 'k1', signsFrom: first, signing: true },
    ]);
    clock.advance({ seconds: CLIENT_KEY_PUBLISH_GRACE_SECONDS });
    expect(clientKeySchedule(keysOf(provider), clock.now()).map(({ kid, signing }) => [kid, signing])).toEqual([['k2', true], ['k1', false]]);
  });

  // F71: when a key starts signing is a fact of the key, set when it was published, never read from its place in the list: removing the key before it changes nothing.
  it('keeps when a key starts signing after the key before it is removed, and stores it on the key', () => {
    const provider = aProvider();
    expect(keysOf(provider)[0]?.signsFrom).toEqual(clock.now()); // the first key signs from its publication
    clock.advance({ seconds: 3600 });
    const published = clock.now();
    expectOk(provider.addClientKey(key('k2', published), ctx()));
    const signsAt = new Date(published.getTime() + CLIENT_KEY_PUBLISH_GRACE_SECONDS * 1000);
    expect(keysOf(provider)[0]?.signsFrom).toEqual(signsAt);
    clock.advance({ seconds: CLIENT_KEY_PUBLISH_GRACE_SECONDS });
    expectOk(provider.removeClientKey('k1', ctx()));
    expect(clientKeySchedule(keysOf(provider), clock.now())).toEqual([{ kid: 'k2', signsFrom: signsAt, signing: true }]);
  });

  it('keeps the previous key signing through two quick rotations', () => {
    const provider = aProvider();
    clock.advance({ seconds: 3600 });
    expectOk(provider.addClientKey(key('k2', clock.now()), ctx()));
    clock.advance({ seconds: 60 });
    expectOk(provider.addClientKey(key('k3', clock.now()), ctx()));
    expect(signingClientKey(keysOf(provider), clock.now())?.kid).toBe('k1');
    clock.advance({ seconds: CLIENT_KEY_PUBLISH_GRACE_SECONDS - 60 });
    expect(signingClientKey(keysOf(provider), clock.now())?.kid).toBe('k2');
  });

  it('refuses to remove the key that signs now: during the grace the previous one, after it the new one; a pending key may be withdrawn', () => {
    const provider = aProvider();
    clock.advance({ seconds: 3600 });
    expectOk(provider.addClientKey(key('k2', clock.now()), ctx()));
    expectErr(provider.removeClientKey('k1', ctx()), ClientKeyInUseError);
    clock.advance({ seconds: CLIENT_KEY_PUBLISH_GRACE_SECONDS });
    expectErr(provider.removeClientKey('k2', ctx()), ClientKeyInUseError);
    expectOk(provider.removeClientKey('k1', ctx()));
    expectOk(provider.addClientKey(key('k3', clock.now()), ctx()));
    expectOk(provider.removeClientKey('k3', ctx()));
  });
});
