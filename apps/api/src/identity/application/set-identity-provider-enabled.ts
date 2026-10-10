import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentSessionRepository } from '../domain/agent-session.repository.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { InsufficientRoleError } from '../domain/identity.errors.js';
import type { IdentityProviderAdministrationPolicy } from './identity-provider-administration.policy.js';
import { loadIdentityProvider } from './load-identity-provider.js';
import { retireIdentityProvider } from './retire-identity-provider.js';
import type { RetirementError } from './retire-identity-provider.js';

export interface SetIdentityProviderEnabledCommand {
  readonly actor: ActorRef;
  /** The caller's text (a path). */
  readonly providerId: string;
  readonly enabled: boolean;
  readonly correlationId?: string;
}

export type SetIdentityProviderEnabledError = InsufficientRoleError | RetirementError;

/**
 * ADR-0046 §11, §12: a TENANT_ADMIN enables or disables one of the organization's providers. Idempotent. Disabling is guarded against locking the organization out and
 * revokes the sessions opened through the provider (`retireIdentityProvider`); a provider of the environment is read-only (§10).
 */
export class SetIdentityProviderEnabled {
  constructor(
    private readonly providers: AgentIdentityProviderRepository,
    private readonly agents: Pick<AgentRepository, 'lockTenantAdminSet' | 'signInProvidersOfActiveTenantAdmins'>,
    private readonly sessions: Pick<AgentSessionRepository, 'findActiveByProvider' | 'save'>,
    private readonly policy: IdentityProviderAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: SetIdentityProviderEnabledCommand): Promise<Result<void, SetIdentityProviderEnabledError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, SetIdentityProviderEnabledError>> => {
      const loaded = await loadIdentityProvider(this.providers, command.providerId);
      if (loaded.isErr()) return loaded;
      const provider = loaded.unwrap();
      if (!command.enabled) return retireIdentityProvider({ providers: this.providers, agents: this.agents, sessions: this.sessions }, provider, (p) => p.disable(ctx), ctx);
      const enabled = provider.enable(ctx);
      if (enabled.isErr()) return enabled;
      return provider.peekEvents().length === 0 ? enabled : this.providers.save(provider);
    });
  }
}
