import type { ProviderDiscovery } from '../../identity/application/ports/provider-discovery.js';
import { isOidcProviderConfig } from '../../identity/infrastructure/config/agent-auth.config.js';
import type { AgentIdentityProviderConfig } from '../../identity/infrastructure/config/agent-auth.config.js';
import { DoctorStatus, finding } from '../doctor-finding.js';
import type { DoctorFinding } from '../doctor-finding.js';

/**
 * The sign-in providers of the environment (`AGENT_IDENTITY_PROVIDERS`): each OIDC or Google provider's discovery document is read as the API reads it at boot (the
 * installation's URL rule), and its redirect URIs (from `PUBLIC_URL` when the entry has none, ADR-0052 §2) are printed to compare with the OAuth client. Never a
 * client secret.
 */
export async function checkSignInProviders(providers: readonly AgentIdentityProviderConfig[], discovery: ProviderDiscovery): Promise<DoctorFinding[]> {
  if (providers.length === 0) return [finding('sign-in', DoctorStatus.WARN, 'NO_SIGN_IN_PROVIDER')];
  const findings: DoctorFinding[] = [];
  for (const provider of providers) {
    if (!isOidcProviderConfig(provider)) {
      findings.push(finding('sign-in', DoctorStatus.OK, 'PROVIDER_BRIDGE', { provider: provider.name, issuer: provider.issuer }));
      continue;
    }
    const discovered = await discovery.discover(provider.issuer, provider.clientAuthMethod, 'INSTALLATION');
    findings.push(
      discovered.isOk()
        ? finding('sign-in', DoctorStatus.OK, 'PROVIDER_DISCOVERED', { provider: provider.name, kind: provider.kind, issuer: provider.issuer, redirectUris: provider.redirectUris })
        : finding('sign-in', DoctorStatus.FAIL, 'PROVIDER_DISCOVERY_FAILED', { provider: provider.name, issuer: provider.issuer, reason: discovered.unwrapErr().reason, redirectUris: provider.redirectUris }),
    );
  }
  return findings;
}
