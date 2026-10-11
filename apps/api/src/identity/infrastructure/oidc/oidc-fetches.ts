import http from 'node:http';
import { createGuardedFetch } from '../../../shared/infrastructure/jose/guarded-jwks-fetch.js';
import type { GuardedFetch } from '../../../shared/infrastructure/jose/guarded-jwks-fetch.js';
import { isLoopbackAddress, isPublicAddress } from '../../../shared/infrastructure/jose/public-address.js';
import type { Resolver } from '../../../shared/infrastructure/jose/public-address.js';
import type { UrlRule } from '../../domain/oidc-settings.js';

/**
 * The guarded fetch of each URL rule (ADR-0046 §9): public addresses only for what an organization configures, public or loopback (and plain http to loopback) for the
 * installation's own providers (F38). An adapter given a single fetch uses it for both: never looser than what it was given.
 */
export type OidcFetches = Readonly<Record<UrlRule, GuardedFetch>>;

export const oidcFetchesOf = (fetch: GuardedFetch | OidcFetches): OidcFetches => (typeof fetch === 'function' ? { STRICT: fetch, INSTALLATION: fetch } : fetch);

/**
 * The installation's guarded fetch (F38, ADR-0046 §9): https to public or loopback addresses, plain http to loopback only, never a redirect, a capped answer. The rule of the
 * installation's own key sets (`JoseExternalTokenVerifier`), for the discovery, the token endpoint and the key set of an OIDC provider of the environment.
 */
export function createInstallationFetch(options: { readonly resolve?: Resolver } = {}): GuardedFetch {
  // The system resolver in production; replaced in tests to play where a name points, with no network.
  const resolver = options.resolve === undefined ? {} : { resolve: options.resolve };
  const secure = createGuardedFetch({ ...resolver, checkAddress: (address) => isPublicAddress(address) || isLoopbackAddress(address) });
  const plain = createGuardedFetch({ ...resolver, transport: http, checkAddress: isLoopbackAddress });
  return (url, init) => (url.startsWith('http:') ? plain(url, init) : secure(url, init));
}
