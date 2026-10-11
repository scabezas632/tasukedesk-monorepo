import type { Result } from '../../../shared/kernel/result.js';
import type { ClientAuthMethod, ProviderEndpoints, UrlRule } from '../../domain/oidc-settings.js';
import type { IdentityProviderDiscoveryFailedError } from '../../domain/identity-provider.errors.js';

/**
 * Reads where an OIDC provider signs people in, redeems codes and publishes its keys (ADR-0046 §1: OpenID Connect Discovery, `<issuer>/.well-known/openid-configuration`),
 * through the SSRF guard (§9). The document must name exactly `issuer`, its endpoints must be https on public DNS names, and what it declares must allow the flow Tasuke runs
 * (the authorization code, PKCE S256, the client authentication `method`, an asymmetric signature of ID tokens). A provider of the installation (`rule` INSTALLATION, F38)
 * may name https or loopback http endpoints, fetched with the installation's fetch.
 */
export interface ProviderDiscovery {
  discover(issuer: string, method: ClientAuthMethod, rule?: UrlRule): Promise<Result<ProviderEndpoints, IdentityProviderDiscoveryFailedError>>;
}
