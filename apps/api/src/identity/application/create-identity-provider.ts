import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AgentIdentityProvider, ProviderKind } from '../domain/agent-identity-provider.js';
import { MAX_PROVIDERS_PER_TENANT } from '../domain/agent-identity-provider.repository.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import { IdentityProviderLimitReachedError, InvalidIdentityProviderDataError } from '../domain/identity-provider.errors.js';
import type { IdentityProviderIssuerTakenError, IdentityProviderSlugTakenError } from '../domain/identity-provider.errors.js';
import type { InsufficientRoleError } from '../domain/identity.errors.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { IdentityProviderAdministrationPolicy } from './identity-provider-administration.policy.js';

export interface CreateIdentityProviderCommand {
  readonly actor: ActorRef;
  /** The kind of provider (ADR-0046 §1): only BRIDGE exists yet. */
  readonly kind: ProviderKind;
  readonly slug: string;
  readonly displayName: string;
  readonly issuer: string;
  readonly jwksUri: string;
  readonly ssoUrl: string;
  readonly correlationId?: string;
}

export type CreateIdentityProviderError =
  | InsufficientRoleError | InvalidIdentityProviderDataError | IdentityProviderSlugTakenError | IdentityProviderIssuerTakenError | IdentityProviderLimitReachedError | ConcurrencyError;

/**
 * ADR-0046 §11: a TENANT_ADMIN adds an identity provider to the organization, enabled at once and audited. Its URLs follow the strict rules (https, public DNS names, §9) and
 * its token rules are those of its kind (§5). The slug must never have been used in the organization (§6), the issuer must be free among its providers, and the organization
 * keeps at most `MAX_PROVIDERS_PER_TENANT`, counted under the per-tenant lock so concurrent creations cannot pass it.
 */
export class CreateIdentityProvider {
  constructor(
    private readonly providers: AgentIdentityProviderRepository,
    /** The per-tenant administration lock, shared with every change of the admin set: the count and the write of two creations never overlap. */
    private readonly agents: Pick<AgentRepository, 'lockTenantAdministration'>,
    private readonly policy: IdentityProviderAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: CreateIdentityProviderCommand): Promise<Result<{ readonly providerId: string }, CreateIdentityProviderError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    // Only BRIDGE exists until the authorization code flow (S8b): another kind is refused, never created as something else (F29).
    if (command.kind !== ProviderKind.BRIDGE) return Err(new InvalidIdentityProviderDataError('kind'));
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<{ readonly providerId: string }, CreateIdentityProviderError>> => {
      // Under the per-tenant lock: of two concurrent creations, the second reads the first one's provider (a write conflict re-runs it), so the cap is never passed.
      await this.agents.lockTenantAdministration();
      const own = (await this.providers.list()).filter((provider) => provider.managedBy === 'TENANT');
      if (own.length >= MAX_PROVIDERS_PER_TENANT) return Err(new IdentityProviderLimitReachedError(MAX_PROVIDERS_PER_TENANT));
      const created = AgentIdentityProvider.create({ slug: command.slug, displayName: command.displayName, issuer: command.issuer, jwksUri: command.jwksUri, ssoUrl: command.ssoUrl }, ctx);
      if (created.isErr()) return created;
      const provider = created.unwrap();
      const saved = await this.providers.save(provider);
      if (saved.isErr()) return saved;
      return Ok({ providerId: provider.id });
    });
  }
}
