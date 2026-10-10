import type { SecretSealer } from '../../shared/application/secret-sealer.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { SecretSealingNotConfiguredError } from '../../shared/domain/secret-sealing.errors.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AgentIdentityProvider, PROVIDER_SLUG, ProviderKind } from '../domain/agent-identity-provider.js';
import type { OidcProviderInput } from '../domain/agent-identity-provider.js';
import { MAX_PROVIDERS_PER_TENANT } from '../domain/agent-identity-provider.repository.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import { IdentityProviderLimitReachedError, InvalidIdentityProviderDataError } from '../domain/identity-provider.errors.js';
import type { IdentityProviderDiscoveryFailedError, IdentityProviderIssuerTakenError, IdentityProviderSlugTakenError } from '../domain/identity-provider.errors.js';
import type { InsufficientRoleError } from '../domain/identity.errors.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { IdentityProviderAdministrationPolicy } from './identity-provider-administration.policy.js';
import { foreignField, oidcInputOf } from './oidc-provider-input.js';
import type { OidcProviderRequest } from './oidc-provider-input.js';
import type { ProviderDiscovery } from './ports/provider-discovery.js';

export interface CreateIdentityProviderCommand extends OidcProviderRequest {
  readonly actor: ActorRef;
  /** The kind of provider (ADR-0046 §1). */
  readonly kind: ProviderKind;
  readonly slug: string;
  readonly displayName: string;
  /** BRIDGE: the key set of the product and where the panel sends the browser. */
  readonly jwksUri?: string | undefined;
  readonly ssoUrl?: string | undefined;
  readonly correlationId?: string;
}

export type CreateIdentityProviderError =
  | InsufficientRoleError
  | InvalidIdentityProviderDataError
  | IdentityProviderSlugTakenError
  | IdentityProviderIssuerTakenError
  | IdentityProviderLimitReachedError
  | IdentityProviderDiscoveryFailedError
  | SecretSealingNotConfiguredError
  | ConcurrencyError;

/** The ports the OIDC kinds need on top of a bridge's: the sealer of their secrets and the discovery of their issuer. */
export interface OidcProviderPorts {
  readonly sealer: SecretSealer;
  readonly discovery: ProviderDiscovery;
}

/**
 * ADR-0046 §11: a TENANT_ADMIN adds an identity provider to the organization, enabled at once and audited. Its URLs follow the strict rules (https, public DNS names, §9) and
 * its token rules are those of its kind (§5). The slug must never have been used in the organization (§6), the issuer must be free among its providers, and the organization
 * keeps at most `MAX_PROVIDERS_PER_TENANT`, counted under the per-tenant lock so concurrent creations cannot pass it. An OIDC or Google Workspace provider (§1-§4) needs a
 * master key (its secret is sealed before anything else) and an issuer whose discovery document can be used; both are settled BEFORE the transaction, which only writes.
 */
export class CreateIdentityProvider {
  constructor(
    private readonly providers: AgentIdentityProviderRepository,
    /** The per-tenant administration lock, shared with every change of the admin set: the count and the write of two creations never overlap. */
    private readonly agents: Pick<AgentRepository, 'lockTenantAdministration'>,
    private readonly policy: IdentityProviderAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly oidc: OidcProviderPorts,
  ) {}

  async execute(command: CreateIdentityProviderCommand): Promise<Result<{ readonly providerId: string }, CreateIdentityProviderError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    // A kind the API does not know is refused, never created as something else (F29); nor is a field another kind takes.
    if (!Object.values(ProviderKind).includes(command.kind)) return Err(new InvalidIdentityProviderDataError('kind'));
    const foreign = foreignField(command.kind, command as unknown as Readonly<Record<string, unknown>>);
    if (foreign !== undefined) return Err(new InvalidIdentityProviderDataError(foreign));
    if (typeof command.slug !== 'string' || !PROVIDER_SLUG.test(command.slug)) return Err(new InvalidIdentityProviderDataError('slug')); // before a secret is sealed for it
    let oidcInput: OidcProviderInput | undefined;
    if (command.kind !== ProviderKind.BRIDGE) {
      const input = await oidcInputOf(command.kind, command, { tenantId: command.actor.tenantId, slug: command.slug, ...this.oidc });
      if (input.isErr()) return input;
      oidcInput = input.unwrap();
    }
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<{ readonly providerId: string }, CreateIdentityProviderError>> => {
      // Under the per-tenant lock: of two concurrent creations, the second reads the first one's provider (a write conflict re-runs it), so the cap is never passed.
      await this.agents.lockTenantAdministration();
      const own = (await this.providers.list()).filter((provider) => provider.managedBy === 'TENANT');
      if (own.length >= MAX_PROVIDERS_PER_TENANT) return Err(new IdentityProviderLimitReachedError(MAX_PROVIDERS_PER_TENANT));
      const created =
        oidcInput === undefined || command.kind === ProviderKind.BRIDGE
          ? AgentIdentityProvider.create({ slug: command.slug, displayName: command.displayName, issuer: command.issuer ?? '', jwksUri: command.jwksUri ?? '', ssoUrl: command.ssoUrl ?? '' }, ctx)
          : AgentIdentityProvider.createOidc({ kind: command.kind, slug: command.slug, displayName: command.displayName, ...oidcInput }, ctx);
      if (created.isErr()) return created;
      const provider = created.unwrap();
      const saved = await this.providers.save(provider);
      if (saved.isErr()) return saved;
      return Ok({ providerId: provider.id });
    });
  }
}
