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

export interface DeleteIdentityProviderCommand {
  readonly actor: ActorRef;
  /** The caller's text (a path). */
  readonly providerId: string;
  readonly correlationId?: string;
}

export type DeleteIdentityProviderError = InsufficientRoleError | RetirementError;

/**
 * ADR-0046 §6, §11, §12: a TENANT_ADMIN deletes one of the organization's providers. Final: it is gone for everybody (a second delete is "not found"), its issuer is free again
 * and its slug is reserved for ever, so the identities linked through it can never come back. Guarded against locking the organization out, and the sessions opened through it
 * are revoked. A provider of the environment is read-only (§10).
 */
export class DeleteIdentityProvider {
  constructor(
    private readonly providers: AgentIdentityProviderRepository,
    private readonly agents: Pick<AgentRepository, 'lockTenantAdminSet' | 'signInProvidersOfActiveTenantAdmins'>,
    private readonly sessions: Pick<AgentSessionRepository, 'findActiveByProvider' | 'save'>,
    private readonly policy: IdentityProviderAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: DeleteIdentityProviderCommand): Promise<Result<void, DeleteIdentityProviderError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, DeleteIdentityProviderError>> => {
      const loaded = await loadIdentityProvider(this.providers, command.providerId);
      if (loaded.isErr()) return loaded;
      return retireIdentityProvider({ providers: this.providers, agents: this.agents, sessions: this.sessions }, loaded.unwrap(), (p) => p.delete(ctx), ctx);
    });
  }
}
