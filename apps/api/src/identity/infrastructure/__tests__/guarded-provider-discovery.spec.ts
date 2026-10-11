import { describe, expect, it } from 'vitest';
import { createGuardedFetch, jwksFetchFailureKind } from '../../../shared/infrastructure/jose/guarded-jwks-fetch.js';
import { isPublicAddress } from '../../../shared/infrastructure/jose/public-address.js';
import type { GuardedFetch } from '../../../shared/infrastructure/jose/guarded-jwks-fetch.js';
import { IdentityProviderDiscoveryFailedError } from '../../domain/identity-provider.errors.js';
import { GuardedProviderDiscovery } from '../oidc/guarded-provider-discovery.js';

const ISSUER = 'https://login.acme.example.com';
const DOCUMENT = {
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/authorize`,
  token_endpoint: `${ISSUER}/token`,
  jwks_uri: `${ISSUER}/keys`,
  response_types_supported: ['code', 'id_token'],
  code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: ['client_secret_basic', 'private_key_jwt'],
  id_token_signing_alg_values_supported: ['RS256'],
};

/** A provider that answers `body` with `status`, and records what was asked. */
function serving(body: unknown, status = 200): { fetch: GuardedFetch; urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    fetch: async (url) => {
      urls.push(url);
      return Promise.resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
    },
  };
}

async function reasonOf(fetch: GuardedFetch, issuer = ISSUER, method: 'client_secret_basic' | 'client_secret_post' | 'private_key_jwt' = 'client_secret_basic'): Promise<string> {
  const result = await new GuardedProviderDiscovery(fetch).discover(issuer, method);
  if (result.isOk()) throw new Error('expected discovery to fail');
  const error = result.unwrapErr();
  expect(error).toBeInstanceOf(IdentityProviderDiscoveryFailedError);
  return error.reason;
}

describe('GuardedProviderDiscovery (OpenID Connect Discovery through the SSRF guard, ADR-0046 §1, §9)', () => {
  it('reads the endpoints of the provider from <issuer>/.well-known/openid-configuration', async () => {
    const { fetch, urls } = serving(DOCUMENT);
    const result = await new GuardedProviderDiscovery(fetch).discover(ISSUER, 'private_key_jwt');
    expect(result.isOk() && result.unwrap()).toEqual({ authorizationEndpoint: `${ISSUER}/authorize`, tokenEndpoint: `${ISSUER}/token`, jwksUri: `${ISSUER}/keys` });
    expect(urls).toEqual([`${ISSUER}/.well-known/openid-configuration`]);
  });

  it('appends the well-known path once to an issuer with a trailing slash (Entra and Okta issuers carry a path)', async () => {
    const issuer = 'https://login.acme.example.com/tenant-1/v2.0/';
    const { fetch, urls } = serving({ ...DOCUMENT, issuer });
    expect((await new GuardedProviderDiscovery(fetch).discover(issuer, 'client_secret_basic')).isOk()).toBe(true);
    expect(urls).toEqual(['https://login.acme.example.com/tenant-1/v2.0/.well-known/openid-configuration']);
  });

  it('accepts a document that does not say what it supports (the lists are optional)', async () => {
    const { fetch } = serving({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/a`, token_endpoint: `${ISSUER}/t`, jwks_uri: `${ISSUER}/k` });
    expect((await new GuardedProviderDiscovery(fetch).discover(ISSUER, 'client_secret_post')).isOk()).toBe(true);
  });

  it.each([
    ['a document that names another issuer (OIDC Discovery §4.3)', { ...DOCUMENT, issuer: 'https://evil.example.com' }, 'ISSUER_MISMATCH'],
    ['the same issuer with a trailing slash: compared exactly', { ...DOCUMENT, issuer: `${ISSUER}/` }, 'ISSUER_MISMATCH'],
    ['an endpoint on plain http', { ...DOCUMENT, token_endpoint: 'http://login.acme.example.com/token' }, 'UNSAFE_ENDPOINT'],
    ['an endpoint on an internal name', { ...DOCUMENT, jwks_uri: 'https://keys.internal/jwks' }, 'UNSAFE_ENDPOINT'],
    ['an endpoint on an IP address', { ...DOCUMENT, authorization_endpoint: 'https://169.254.169.254/authorize' }, 'UNSAFE_ENDPOINT'],
    ['a missing endpoint', { ...DOCUMENT, token_endpoint: undefined }, 'UNSAFE_ENDPOINT'],
    ['no authorization code flow', { ...DOCUMENT, response_types_supported: ['id_token'] }, 'UNSUPPORTED'],
    ['no PKCE S256', { ...DOCUMENT, code_challenge_methods_supported: ['plain'] }, 'UNSUPPORTED'],
    ['no asymmetric ID token signature', { ...DOCUMENT, id_token_signing_alg_values_supported: ['HS256'] }, 'UNSUPPORTED'],
    ['a list that is not a list', { ...DOCUMENT, response_types_supported: 'code' }, 'UNSUPPORTED'],
    ['not an object', ['issuer'], 'INVALID_DOCUMENT'],
    ['not JSON', 'not json', 'INVALID_DOCUMENT'],
  ])('refuses %s', async (_, document, reason) => {
    expect(await reasonOf(serving(document).fetch)).toBe(reason);
  });

  it('refuses a client authentication the provider does not offer', async () => {
    expect(await reasonOf(serving({ ...DOCUMENT, token_endpoint_auth_methods_supported: ['client_secret_post'] }).fetch, ISSUER, 'private_key_jwt')).toBe('UNSUPPORTED');
  });

  it.each([404, 302, 500])('treats a %s as a provider that cannot be read (a redirect is never followed)', async (status) => {
    expect(await reasonOf(serving(DOCUMENT, status).fetch)).toBe('UNREACHABLE');
  });

  it('treats a fetch that fails (a timeout, a refused address) as a provider that cannot be read', async () => {
    expect(await reasonOf(() => Promise.reject(new TypeError('fetch failed')))).toBe('UNREACHABLE');
  });

  // F42: UNREACHABLE alone is what any failed fetch gives. The guard itself must be what refused: it judged the resolved address and the fetch failed with ITS refusal
  // (no connection was attempted), so a fetch without the guard (or a guard that lets loopback through) turns this red.
  it('never connects to a private address, even for a name that looks public (the real guarded fetch)', async () => {
    const judged: string[] = [];
    const refusals: Array<string | undefined> = [];
    const guarded = createGuardedFetch({
      resolve: (_, __, callback) => callback(null, [{ address: '127.0.0.1', family: 4 }]),
      checkAddress: (address) => {
        judged.push(address);
        return isPublicAddress(address);
      },
    });
    const observed: GuardedFetch = (url, init) =>
      guarded(url, init).catch((error: unknown) => {
        refusals.push(jwksFetchFailureKind(error));
        throw error;
      });
    expect(await reasonOf(observed)).toBe('UNREACHABLE');
    expect(judged).toEqual(['127.0.0.1']);
    expect(refusals).toEqual(['BLOCKED_ADDRESS']);
  });

  // F38: a provider of the installation (single mode) may live on this machine: its document may name loopback http endpoints, fetched with the installation's fetch.
  describe('under the installation\'s rule (F38)', () => {
    const LOCAL = 'http://localhost:4010/oidc';
    const local = { ...DOCUMENT, issuer: LOCAL, authorization_endpoint: 'http://localhost:4010/oidc/authorize', token_endpoint: 'http://localhost:4010/oidc/token', jwks_uri: 'http://localhost:4010/.well-known/jwks.json' };

    it('accepts loopback http endpoints, read with the installation\'s fetch only', async () => {
      const strict = serving(local);
      const installation = serving(local);
      const result = await new GuardedProviderDiscovery({ STRICT: strict.fetch, INSTALLATION: installation.fetch }).discover(LOCAL, 'client_secret_basic', 'INSTALLATION');
      expect(result.unwrap()).toEqual({ authorizationEndpoint: 'http://localhost:4010/oidc/authorize', tokenEndpoint: 'http://localhost:4010/oidc/token', jwksUri: 'http://localhost:4010/.well-known/jwks.json' });
      expect([strict.urls, installation.urls]).toEqual([[], ['http://localhost:4010/oidc/.well-known/openid-configuration']]);
    });

    it('still refuses an endpoint on plain http that is not this machine, and the same document under the strict rule', async () => {
      const remote = serving({ ...local, token_endpoint: 'http://10.0.0.1/token' });
      expect((await new GuardedProviderDiscovery({ STRICT: remote.fetch, INSTALLATION: remote.fetch }).discover(LOCAL, 'client_secret_basic', 'INSTALLATION')).unwrapErr().reason).toBe('UNSAFE_ENDPOINT');
      expect(await reasonOf(serving(local).fetch, LOCAL)).toBe('UNSAFE_ENDPOINT');
    });

    // F53: the relaxed rule is the operator's for a provider on this machine. A public issuer's document is remote content: if it could name loopback or plain-http
    // endpoints, whoever controls that document would point Tasuke at its own host (SSRF), so its endpoints follow the strict rule and it is read with the strict fetch.
    it.each([
      ['a loopback https endpoint', { token_endpoint: 'https://127.0.0.1/token' }],
      ['a localhost http endpoint', { jwks_uri: 'http://localhost:4010/.well-known/jwks.json' }],
      ['an endpoint on an internal name', { authorization_endpoint: 'https://idp.internal/authorize' }],
    ])('refuses %s named by the document of a public issuer', async (_, endpoint) => {
      const remote = serving({ ...DOCUMENT, ...endpoint });
      expect((await new GuardedProviderDiscovery({ STRICT: remote.fetch, INSTALLATION: remote.fetch }).discover(ISSUER, 'client_secret_basic', 'INSTALLATION')).unwrapErr().reason).toBe('UNSAFE_ENDPOINT');
    });

    it('reads the document of a public issuer with the strict fetch (public addresses only), and accepts its public endpoints', async () => {
      const strict = serving(DOCUMENT);
      const installation = serving(DOCUMENT);
      const result = await new GuardedProviderDiscovery({ STRICT: strict.fetch, INSTALLATION: installation.fetch }).discover(ISSUER, 'client_secret_basic', 'INSTALLATION');
      expect(result.unwrap()).toEqual({ authorizationEndpoint: `${ISSUER}/authorize`, tokenEndpoint: `${ISSUER}/token`, jwksUri: `${ISSUER}/keys` });
      expect([strict.urls, installation.urls]).toEqual([[`${ISSUER}/.well-known/openid-configuration`], []]);
    });
  });
});
