import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { GuardedFetch } from '../../../shared/infrastructure/jose/guarded-jwks-fetch.js';
import { endpointRuleOf, urlUnder } from '../../domain/oidc-settings.js';
import type { UrlRule } from '../../domain/oidc-settings.js';
import { oidcFetchesOf } from './oidc-fetches.js';
import type { OidcFetches } from './oidc-fetches.js';
import type { ProviderDiscovery } from '../../application/ports/provider-discovery.js';
import type { ClientAuthMethod, ProviderEndpoints } from '../../domain/oidc-settings.js';
import { IdentityProviderDiscoveryFailedError } from '../../domain/identity-provider.errors.js';
import type { DiscoveryFailureReason } from '../../domain/identity-provider.errors.js';

/** The ID token signatures the verifier accepts (asymmetric only): a provider must offer at least one of them. */
const ACCEPTED_ID_TOKEN_ALGORITHMS = ['RS256', 'ES256', 'EdDSA'];
const DEFAULT_TIMEOUT_MS = 5000;

const failed = (reason: DiscoveryFailureReason): Result<never, IdentityProviderDiscoveryFailedError> => Err(new IdentityProviderDiscoveryFailedError(reason));

/** A list the document may declare: absent means "not said" (accepted); present, it must hold `value`. */
function declares(doc: Record<string, unknown>, field: string, accepts: (values: readonly unknown[]) => boolean): boolean {
  const values = doc[field];
  if (values === undefined) return true;
  return Array.isArray(values) && accepts(values);
}

/**
 * `ProviderDiscovery` over the guarded fetch (ADR-0046 §9): no redirect, public addresses only, a capped answer, a timeout. What the document says is trusted only as far
 * as the rules below: the issuer it names must be exactly the one configured (OpenID Connect Discovery §4.3), and every endpoint must be https on a public DNS name, so
 * a provider cannot point Tasuke at an internal host through its own document. A provider of the installation (F38) whose issuer is on this machine is read with the
 * installation's fetch and its endpoints follow the installation's rule (https, or plain http on this machine); any other issuer, the installation's included, is read with
 * the strict fetch and its endpoints follow the strict rule (F53: the document is remote content, whoever configured the issuer).
 */
export class GuardedProviderDiscovery implements ProviderDiscovery {
  private readonly fetches: OidcFetches;

  constructor(
    fetch: GuardedFetch | OidcFetches,
    private readonly timeoutMs = DEFAULT_TIMEOUT_MS,
  ) {
    this.fetches = oidcFetchesOf(fetch);
  }

  async discover(issuer: string, method: ClientAuthMethod, rule: UrlRule = 'STRICT'): Promise<Result<ProviderEndpoints, IdentityProviderDiscoveryFailedError>> {
    const endpointRule = endpointRuleOf(issuer, rule);
    let doc: unknown;
    try {
      const response = await this.fetches[endpointRule](`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(this.timeoutMs) });
      if (response.status !== 200) return failed('UNREACHABLE');
      doc = JSON.parse(await response.text());
    } catch (error) {
      return failed(error instanceof SyntaxError ? 'INVALID_DOCUMENT' : 'UNREACHABLE');
    }
    if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) return failed('INVALID_DOCUMENT');
    const document = doc as Record<string, unknown>;
    if (document['issuer'] !== issuer) return failed('ISSUER_MISMATCH');
    const endpoints = ['authorization_endpoint', 'token_endpoint', 'jwks_uri'].map((field) => urlUnder(document[field], endpointRule));
    const [authorizationEndpoint, tokenEndpoint, jwksUri] = endpoints;
    if (authorizationEndpoint === undefined || tokenEndpoint === undefined || jwksUri === undefined) return failed('UNSAFE_ENDPOINT');
    const supported =
      declares(document, 'response_types_supported', (values) => values.includes('code')) &&
      declares(document, 'code_challenge_methods_supported', (values) => values.includes('S256')) &&
      declares(document, 'token_endpoint_auth_methods_supported', (values) => values.includes(method)) &&
      declares(document, 'id_token_signing_alg_values_supported', (values) => values.some((value) => typeof value === 'string' && ACCEPTED_ID_TOKEN_ALGORITHMS.includes(value)));
    if (!supported) return failed('UNSUPPORTED');
    return Ok({ authorizationEndpoint, tokenEndpoint, jwksUri });
  }
}
