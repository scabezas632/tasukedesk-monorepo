import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ProviderKind, ProviderManagement } from '../domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import type { InsufficientRoleError } from '../domain/identity.errors.js';
import type { IdentityProviderAdministrationPolicy } from './identity-provider-administration.policy.js';

export interface ListIdentityProvidersQuery {
  readonly actor: ActorRef;
}

/** What a TENANT_ADMIN reads of a provider: its configuration. A BRIDGE has no secret; a secret would never be here. */
export interface IdentityProviderRow {
  readonly id: string;
  readonly slug: string;
  readonly kind: ProviderKind;
  readonly displayName: string;
  readonly managedBy: ProviderManagement;
  readonly enabled: boolean;
  readonly issuer: string;
  readonly jwksUri: string;
  /** `null` for a provider of the environment. */
  readonly ssoUrl: string | null;
  readonly createdAt: Date;
}

/**
 * The providers of the organization that are not deleted, oldest first (ADR-0046 §11): the organization's own and, in single mode, those of the environment (read-only). One
 * small list (`MAX_PROVIDERS_PER_TENANT` of its own), so no pages. The policy answers first.
 */
export class ListIdentityProviders {
  constructor(
    private readonly providers: Pick<AgentIdentityProviderRepository, 'list'>,
    private readonly policy: IdentityProviderAdministrationPolicy,
  ) {}

  async execute(query: ListIdentityProvidersQuery): Promise<Result<IdentityProviderRow[], InsufficientRoleError>> {
    const allowed = this.policy.check(query.actor);
    if (allowed.isErr()) return allowed;
    return Ok(
      (await this.providers.list()).map((provider) => {
        const { id, slug, displayName, managedBy, enabled, settings, createdAt } = provider.toSnapshot();
        return { id, slug, kind: settings.kind, displayName, managedBy, enabled, issuer: settings.issuer, jwksUri: settings.jwksUri, ssoUrl: settings.ssoUrl, createdAt };
      }),
    );
  }
}
