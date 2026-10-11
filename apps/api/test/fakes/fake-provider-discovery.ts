import type { ProviderDiscovery } from '../../src/identity/application/ports/provider-discovery.js';
import { IdentityProviderDiscoveryFailedError } from '../../src/identity/domain/identity-provider.errors.js';
import type { DiscoveryFailureReason } from '../../src/identity/domain/identity-provider.errors.js';
import type { ClientAuthMethod, ProviderEndpoints, UrlRule } from '../../src/identity/domain/oidc-settings.js';
import { Err, Ok } from '../../src/shared/kernel/result.js';
import type { Result } from '../../src/shared/kernel/result.js';

/** The endpoints a well-behaved issuer publishes under its own origin. */
export const endpointsOf = (issuer: string): ProviderEndpoints => ({ authorizationEndpoint: `${issuer}/authorize`, tokenEndpoint: `${issuer}/token`, jwksUri: `${issuer}/keys` });

/** A `ProviderDiscovery` with no network: every issuer answers `endpointsOf(issuer)` unless a failure was set for it. Records what was asked. */
export class FakeProviderDiscovery implements ProviderDiscovery {
  readonly asked: Array<{ issuer: string; method: ClientAuthMethod; rule?: UrlRule }> = [];
  private readonly failures = new Map<string, DiscoveryFailureReason>();

  failFor(issuer: string, reason: DiscoveryFailureReason): void {
    this.failures.set(issuer, reason);
  }

  async discover(issuer: string, method: ClientAuthMethod, rule: UrlRule = 'STRICT'): Promise<Result<ProviderEndpoints, IdentityProviderDiscoveryFailedError>> {
    this.asked.push(rule === 'STRICT' ? { issuer, method } : { issuer, method, rule });
    const failure = this.failures.get(issuer);
    return Promise.resolve(failure === undefined ? Ok(endpointsOf(issuer)) : Err(new IdentityProviderDiscoveryFailedError(failure)));
  }
}
