import type { SecretSealer } from '../../../shared/application/secret-sealer.js';
import type { GuardedFetch } from '../../../shared/infrastructure/jose/guarded-jwks-fetch.js';
import { oidcFetchesOf } from './oidc-fetches.js';
import type { OidcFetches } from './oidc-fetches.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { CodeRedemption, OidcTokenClient } from '../../application/ports/oidc-sign-in.js';
import { providerSecretContext } from '../../application/oidc-provider-input.js';
import { AuthenticationFailedError, IdentityProviderUnavailableError } from '../../domain/identity.errors.js';
import { ClientAuthMethod } from '../../domain/oidc-settings.js';

const DEFAULT_TIMEOUT_MS = 5000;

/** RFC 6749 §2.3.1: the client id and secret are form-urlencoded before they are joined for HTTP Basic. */
const formEncoded = (value: string): string => encodeURIComponent(value).replaceAll('%20', '+');

/** Signs the client assertion of `private_key_jwt` (RFC 7523): given the provider, its token endpoint and the context of its keys. Absent until the client keys exist. */
export type ClientAssertionSigner = (redemption: CodeRedemption) => Promise<string>;

/**
 * `OidcTokenClient` over the guarded fetch (ADR-0046 §3, §9): a POST of the code, the redirect URI and the PKCE verifier to the token endpoint the discovery found, with the
 * client authentication of the provider. The client secret is opened here, sent, and kept nowhere; nothing of the request or the answer is logged. A refusal of the provider
 * (400/401: a code that is used, expired or not issued for this client, redirect URI or challenge) is the generic 401; anything else (5xx, network, timeout, an answer without
 * an ID token) is the provider being unavailable (503). A provider of the installation (F38) is reached with the installation's fetch.
 */
export class GuardedOidcTokenClient implements OidcTokenClient {
  private readonly fetches: OidcFetches;

  constructor(
    fetch: GuardedFetch | OidcFetches,
    private readonly sealer: SecretSealer,
    private readonly signAssertion?: ClientAssertionSigner,
    private readonly timeoutMs = DEFAULT_TIMEOUT_MS,
  ) {
    this.fetches = oidcFetchesOf(fetch);
  }

  async redeem(redemption: CodeRedemption): Promise<Result<{ readonly idToken: string }, AuthenticationFailedError | IdentityProviderUnavailableError>> {
    const { provider, code, redirectUri, codeVerifier, slug } = redemption;
    const unavailable = (): Result<never, IdentityProviderUnavailableError> => Err(new IdentityProviderUnavailableError(slug, 'TOKEN_ENDPOINT_FAILED'));
    const form = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: codeVerifier });
    const headers: Record<string, string> = { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' };
    const { credentials } = provider;
    if (credentials.method === ClientAuthMethod.PRIVATE_KEY_JWT) {
      if (this.signAssertion === undefined) return unavailable();
      form.set('client_id', provider.clientId);
      form.set('client_assertion_type', 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer');
      form.set('client_assertion', await this.signAssertion(redemption));
    } else {
      const secret = await this.sealer.unseal(credentials.secret, providerSecretContext(redemption.tenantId, slug, 'client-secret'));
      if (credentials.method === ClientAuthMethod.CLIENT_SECRET_BASIC) {
        headers['authorization'] = `Basic ${Buffer.from(`${formEncoded(provider.clientId)}:${formEncoded(secret)}`).toString('base64')}`;
      } else {
        form.set('client_id', provider.clientId);
        form.set('client_secret', secret);
      }
    }
    let status: number;
    let body: unknown;
    try {
      const response = await this.fetches[redemption.urlRule ?? 'STRICT'](provider.tokenEndpoint, { method: 'POST', headers, body: form.toString(), signal: AbortSignal.timeout(this.timeoutMs) });
      status = response.status;
      body = await response.json().catch(() => undefined);
    } catch {
      return unavailable();
    }
    if (status === 400 || status === 401) return Err(new AuthenticationFailedError('CODE_REJECTED', slug));
    const idToken = status === 200 && typeof body === 'object' && body !== null ? (body as Record<string, unknown>)['id_token'] : undefined;
    return typeof idToken === 'string' && idToken !== '' ? Ok({ idToken }) : unavailable();
  }
}
