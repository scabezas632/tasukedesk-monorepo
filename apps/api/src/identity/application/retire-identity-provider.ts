import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { SessionRevocationReason } from '../domain/agent-session.js';
import type { AgentSessionRepository } from '../domain/agent-session.repository.js';
import type { AgentIdentityProvider } from '../domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import { LastAdminSignInProviderError } from '../domain/identity-provider.errors.js';
import type { IdentityProviderIssuerTakenError, IdentityProviderManagedByEnvironmentError, IdentityProviderNotFoundError, IdentityProviderSlugTakenError } from '../domain/identity-provider.errors.js';

export interface RetirementStores {
  readonly providers: AgentIdentityProviderRepository;
  readonly agents: Pick<AgentRepository, 'lockTenantAdministration' | 'signInProvidersOfActiveTenantAdmins'>;
  readonly sessions: Pick<AgentSessionRepository, 'revokeOpenByProvider'>;
}

export type RetirementError =
  | IdentityProviderManagedByEnvironmentError | IdentityProviderNotFoundError | LastAdminSignInProviderError | IdentityProviderSlugTakenError | IdentityProviderIssuerTakenError
  | ConcurrencyError;

/**
 * Disabling or deleting a provider (ADR-0046 §11, §12), inside the caller's unit of work:
 *
 * - The lockout guard: a provider that is a way in for an active tenant admin may only go while an active admin can still sign in through another ENABLED provider (the
 *   environment's included). It first locks the tenant admin set, the sentinel every change of the admins writes too, so two retirements (or a retirement and a change of
 *   the admins that also checks) cannot both pass on what each read before the other wrote.
 * - `change` disables or deletes it (the aggregate refuses a provider of the environment or a deleted one).
 * - Every session opened through it that is still open is revoked at once, each with its own event: an access token already handed out lives out its 15 minutes, nothing
 *   refreshes it.
 */
export async function retireIdentityProvider(
  stores: RetirementStores,
  provider: AgentIdentityProvider,
  change: (provider: AgentIdentityProvider) => Result<void, IdentityProviderManagedByEnvironmentError | IdentityProviderNotFoundError>,
  ctx: DomainContext,
): Promise<Result<void, RetirementError>> {
  if (provider.isUsable() && provider.managedBy === 'TENANT') {
    await stores.agents.lockTenantAdministration();
    const ways = new Set(await stores.agents.signInProvidersOfActiveTenantAdmins());
    if (ways.has(provider.slug)) {
      const others = (await stores.providers.findEnabled()).filter((enabled) => enabled.id !== provider.id && ways.has(enabled.slug));
      if (others.length === 0) return Err(new LastAdminSignInProviderError());
    }
  }
  const changed = change(provider);
  if (changed.isErr()) return changed;
  if (provider.peekEvents().length === 0) return Ok(undefined); // already so: nothing to write
  const saved = await stores.providers.save(provider);
  if (saved.isErr()) return saved;
  // At once, in the same unit of work: a racing refresh is a write conflict the unit of work re-runs (as for the deactivation of an agent).
  const revoked = await stores.sessions.revokeOpenByProvider(provider.slug, SessionRevocationReason.PROVIDER_DISABLED, ctx);
  return revoked.isErr() ? revoked : Ok(undefined);
}
