import { describe, expect, it } from 'vitest';
import { FakeSecretSealer } from '../../../../test/fakes/fake-secret-sealer.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { GuardedFetch, GuardedFetchInit } from '../../../shared/infrastructure/jose/guarded-jwks-fetch.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import type { CodeRedemption } from '../../application/ports/oidc-sign-in.js';
import type { OidcSettings } from '../../domain/agent-identity-provider.js';
import { AuthenticationFailedError, IdentityProviderUnavailableError } from '../../domain/identity.errors.js';
import { NO_JIT } from '../../domain/oidc-settings.js';
import type { ClientCredentials } from '../../domain/oidc-settings.js';
import { GuardedOidcTokenClient } from '../oidc/guarded-oidc-token-client.js';

const CONTEXT = `identity-provider:${TEST_TENANT_ID}:acme-entra:client-secret`;
const settings = (credentials: ClientCredentials): OidcSettings => ({
  kind: 'OIDC', issuer: 'https://login.acme.example.com', clientId: 'tasuke staff', credentials, redirectUris: ['https://acme.desk.example.com/cb'], allowedDomains: [], jit: NO_JIT,
  authorizationEndpoint: 'https://login.acme.example.com/authorize', tokenEndpoint: 'https://login.acme.example.com/token', jwksUri: 'https://login.acme.example.com/keys', discoveredAt: null,
});
const redemption = (credentials: ClientCredentials): CodeRedemption => ({
  provider: settings(credentials), tenantId: TEST_TENANT_ID, slug: 'acme-entra', code: 'the-code', redirectUri: 'https://acme.desk.example.com/cb', codeVerifier: 'the-verifier',
});
const BASIC: ClientCredentials = { method: 'client_secret_basic', secret: `sealed(${CONTEXT})s3cr:t+&` as SealedSecret };
const POST: ClientCredentials = { method: 'client_secret_post', secret: `sealed(${CONTEXT})s3cr:t+&` as SealedSecret };

/** A token endpoint that answers `status` with `body` and records the request. */
function endpoint(status: number, body: unknown): { fetch: GuardedFetch; calls: Array<{ url: string; init: GuardedFetchInit }> } {
  const calls: Array<{ url: string; init: GuardedFetchInit }> = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return Promise.resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
    },
  };
}

describe('GuardedOidcTokenClient (RFC 6749 §4.1.3, RFC 7636, ADR-0046 §3)', () => {
  it('posts the code, the redirect URI and the PKCE verifier to the token endpoint, with the secret in HTTP Basic (form-encoded first, RFC 6749 §2.3.1)', async () => {
    const { fetch, calls } = endpoint(200, { id_token: 'the-id-token', access_token: 'x' });
    expect(expectOk(await new GuardedOidcTokenClient(fetch, new FakeSecretSealer()).redeem(redemption(BASIC)))).toEqual({ idToken: 'the-id-token' });
    const [call] = calls;
    expect([call?.url, call?.init.method]).toEqual(['https://login.acme.example.com/token', 'POST']);
    expect(Object.fromEntries(new URLSearchParams(call?.init.body))).toEqual({ grant_type: 'authorization_code', code: 'the-code', redirect_uri: 'https://acme.desk.example.com/cb', code_verifier: 'the-verifier' });
    const headers = new Headers(call?.init.headers);
    expect(headers.get('content-type')).toBe('application/x-www-form-urlencoded');
    expect(Buffer.from((headers.get('authorization') ?? '').replace('Basic ', ''), 'base64').toString()).toBe('tasuke+staff:s3cr%3At%2B%26');
  });

  it('sends the client id and secret in the body for client_secret_post, and no Authorization header', async () => {
    const { fetch, calls } = endpoint(200, { id_token: 't' });
    expectOk(await new GuardedOidcTokenClient(fetch, new FakeSecretSealer()).redeem(redemption(POST)));
    const form = new URLSearchParams(calls[0]?.init.body);
    expect([form.get('client_id'), form.get('client_secret'), new Headers(calls[0]?.init.headers).has('authorization')]).toEqual(['tasuke staff', 's3cr:t+&', false]);
  });

  it('opens the secret only with the context of its provider: a secret of another provider is a fault', async () => {
    const { fetch } = endpoint(200, { id_token: 't' });
    const foreign: ClientCredentials = { method: 'client_secret_basic', secret: 'sealed(identity-provider:x:other:client-secret)s' as SealedSecret };
    await expect(new GuardedOidcTokenClient(fetch, new FakeSecretSealer()).redeem(redemption(foreign))).rejects.toThrow('The sealed secret cannot be opened');
  });

  it.each([400, 401])('answers a code the provider refuses (%s) as the generic authentication failure', async (status) => {
    const { fetch } = endpoint(status, { error: 'invalid_grant' });
    expect(expectErr(await new GuardedOidcTokenClient(fetch, new FakeSecretSealer()).redeem(redemption(BASIC)), AuthenticationFailedError).reason).toBe('CODE_REJECTED');
  });

  it.each<[string, GuardedFetch]>([
    ['a 500', endpoint(500, 'oops').fetch],
    ['a redirect (never followed)', endpoint(302, '').fetch],
    ['an answer without an ID token', endpoint(200, { access_token: 'x' }).fetch],
    ['an answer that is not JSON', endpoint(200, 'not json').fetch],
    ['a fetch that fails (timeout, blocked address)', () => Promise.reject(new TypeError('fetch failed'))],
  ])('answers %s as the provider being unavailable (503)', async (_, fetch) => {
    expect(expectErr(await new GuardedOidcTokenClient(fetch, new FakeSecretSealer()).redeem(redemption(BASIC)), IdentityProviderUnavailableError).reason).toBe('TOKEN_ENDPOINT_FAILED');
  });

  it('signs a client assertion for private_key_jwt with the signer it is given (RFC 7523)', async () => {
    const { fetch, calls } = endpoint(200, { id_token: 't' });
    const pkj: ClientCredentials = { method: 'private_key_jwt', keys: [{ kid: 'k1', publicJwk: {}, privateKey: 'sealed' as SealedSecret, createdAt: new Date(), signsFrom: new Date() }] };
    expectOk(await new GuardedOidcTokenClient(fetch, new FakeSecretSealer(), (r) => Promise.resolve(`assertion-for-${r.slug}`)).redeem(redemption(pkj)));
    const form = new URLSearchParams(calls[0]?.init.body);
    expect([form.get('client_id'), form.get('client_assertion_type'), form.get('client_assertion'), form.has('client_secret')]).toEqual([
      'tasuke staff', 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', 'assertion-for-acme-entra', false,
    ]);
  });

  it('posts to the token endpoint of a provider of the installation with the installation\'s fetch (F38)', async () => {
    const strict = endpoint(200, { id_token: 'strict' });
    const installation = endpoint(200, { id_token: 'installation' });
    const client = new GuardedOidcTokenClient({ STRICT: strict.fetch, INSTALLATION: installation.fetch }, new FakeSecretSealer());
    expect(expectOk(await client.redeem({ ...redemption(BASIC), urlRule: 'INSTALLATION' }))).toEqual({ idToken: 'installation' });
    expect(expectOk(await client.redeem(redemption(BASIC)))).toEqual({ idToken: 'strict' });
  });
});
