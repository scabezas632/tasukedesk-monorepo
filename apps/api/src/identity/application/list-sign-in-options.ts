import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { ProviderKind } from '../domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';

/** One way to sign in, as the login page shows it: the slug it starts the sign-in with, the name it shows and the kind (which button, which flow). */
export interface SignInOption {
  readonly slug: string;
  readonly displayName: string;
  readonly kind: ProviderKind;
  /** F68, a bridge only: where its users are sent to sign in (public by nature). Absent for the OIDC kinds and for a bridge of the environment whose entry names none (F77). */
  readonly ssoUrl?: string;
}

/**
 * F63: the ways to sign in to an organization, for its login page, before anybody is signed in. The enabled providers only, oldest first, by slug, display name and kind,
 * and a bridge's `ssoUrl` (F68: where its users are sent, public by nature): never an issuer, a client id, another URL, a domain or the JIT settings. The caller resolves the organization; one it cannot
 * resolve gets the same empty answer as one without providers, so the answer never tells which organizations exist.
 */
export class ListSignInOptions {
  constructor(private readonly providers: Pick<AgentIdentityProviderRepository, 'findEnabledOf'>) {}

  async execute(query: { readonly tenantId: TenantId }): Promise<readonly SignInOption[]> {
    const enabled = await this.providers.findEnabledOf(query.tenantId);
    return enabled.map((provider) => {
      const { slug, displayName, settings } = provider.toSnapshot();
      const ssoUrl = settings.kind === ProviderKind.BRIDGE ? settings.ssoUrl : null;
      return { slug, displayName, kind: settings.kind, ...(ssoUrl === null ? {} : { ssoUrl }) };
    });
  }
}
