import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import type {
  IdentityProviderIssuerImmutableError,
  IdentityProviderIssuerTakenError,
  IdentityProviderManagedByEnvironmentError,
  IdentityProviderNotFoundError,
  IdentityProviderSlugTakenError,
  InvalidIdentityProviderDataError,
} from '../domain/identity-provider.errors.js';
import type { InsufficientRoleError } from '../domain/identity.errors.js';
import type { IdentityProviderAdministrationPolicy } from './identity-provider-administration.policy.js';
import { loadIdentityProvider } from './load-identity-provider.js';

export interface UpdateIdentityProviderCommand {
  readonly actor: ActorRef;
  /** The caller's text (a path). */
  readonly providerId: string;
  readonly displayName: string;
  readonly issuer: string;
  readonly jwksUri: string;
  readonly ssoUrl: string;
  readonly correlationId?: string;
}

export type UpdateIdentityProviderError =
  | InsufficientRoleError | IdentityProviderNotFoundError | IdentityProviderManagedByEnvironmentError | InvalidIdentityProviderDataError | IdentityProviderIssuerImmutableError
  | IdentityProviderIssuerTakenError
  | IdentityProviderSlugTakenError | ConcurrencyError;

/**
 * ADR-0046 §11: a TENANT_ADMIN replaces the editable settings of one of the organization's providers (the slug, the kind and the issuer never change: an issuer that is not
 * the provider's is a 409, and moving to another issuer is creating another provider). Idempotent: what did not change is not
 * recorded. A provider of the environment is read-only (§10) and a deleted one is gone.
 */
export class UpdateIdentityProvider {
  constructor(
    private readonly providers: AgentIdentityProviderRepository,
    private readonly policy: IdentityProviderAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: UpdateIdentityProviderCommand): Promise<Result<void, UpdateIdentityProviderError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, UpdateIdentityProviderError>> => {
      const loaded = await loadIdentityProvider(this.providers, command.providerId);
      if (loaded.isErr()) return loaded;
      const provider = loaded.unwrap();
      const updated = provider.update({ displayName: command.displayName, issuer: command.issuer, jwksUri: command.jwksUri, ssoUrl: command.ssoUrl }, ctx);
      if (updated.isErr()) return updated;
      if (provider.peekEvents().length === 0) return Ok(undefined); // nothing changed: nothing to write
      return this.providers.save(provider);
    });
  }
}
