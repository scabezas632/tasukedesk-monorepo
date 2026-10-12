import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import { ProviderManagement } from '../domain/agent-identity-provider.js';
import { IdentityProviderManagedByEnvironmentError, InvalidIdentityProviderDataError } from '../domain/identity-provider.errors.js';
import { OwnEmailDomainUnknownError } from '../domain/identity.errors.js';
import { emailDomainOf } from '../domain/oidc-settings.js';
import type { IdentityProviderAdministrationPolicy } from './identity-provider-administration.policy.js';
import { loadIdentityProvider } from './load-identity-provider.js';
import type { UpdateIdentityProvider, UpdateIdentityProviderError } from './update-identity-provider.js';

/**
 * The e-mail domain of the agent who acts, in lowercase, from their own account (the e-mail a verified sign-in gave it): `undefined` for an account without one. The
 * domain only, and only to the agent themselves: the address is never read out (personal data, ADR-0017).
 */
export async function ownEmailDomainOf(agents: Pick<AgentRepository, 'findById'>, actor: ActorRef): Promise<string | undefined> {
  if (actor.type !== 'AGENT') return undefined;
  const id = canonicalUuid(actor.agentId);
  if (id === undefined) return undefined;
  const found = await agents.findById(id);
  const email = found.isSome() ? found.unwrap().toSnapshot().email : null;
  return email === null ? undefined : emailDomainOf(email);
}

export interface EnableJustInTimeForOwnDomainCommand {
  readonly actor: ActorRef;
  /** The caller's text (a path or a body). */
  readonly providerId: string;
  readonly correlationId?: string;
}

export type EnableJustInTimeForOwnDomainError = UpdateIdentityProviderError | OwnEmailDomainUnknownError;

/**
 * SP-13d («Primeros pasos»), ADR-0046 §13: one click that turns on just-in-time sign-in in a provider of the organization for the e-mail domain of the administrator who
 * clicks: new colleagues of that domain who sign in get an agent with no role and no team. It is the provider's usual edit (`UpdateIdentityProvider`) with the rest of its
 * settings as they are and the domain added to its JIT domains, so every rule of a provider holds: TENANT_ADMIN only, never a public e-mail domain, never personal Google
 * accounts, a Workspace provider only for one of its domains, a provider of the environment left to the environment (409). Idempotent.
 */
export class EnableJustInTimeForOwnDomain {
  constructor(
    private readonly agents: Pick<AgentRepository, 'findById'>,
    private readonly providers: Pick<AgentIdentityProviderRepository, 'findById'>,
    private readonly policy: IdentityProviderAdministrationPolicy,
    private readonly update: UpdateIdentityProvider,
  ) {}

  async execute(command: EnableJustInTimeForOwnDomainCommand): Promise<Result<{ readonly domain: string }, EnableJustInTimeForOwnDomainError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const found = await loadIdentityProvider(this.providers, command.providerId);
    if (found.isErr()) return found;
    const provider = found.unwrap();
    // The environment's providers are the environment's (§10): their JIT is set in AGENT_IDENTITY_PROVIDERS, whatever their kind.
    if (provider.managedBy === ProviderManagement.ENVIRONMENT) return Err(new IdentityProviderManagedByEnvironmentError());
    // The provider first: an id that is not the organization's is "not found" whoever asks, whatever their account holds.
    const domain = await ownEmailDomainOf(this.agents, command.actor);
    if (domain === undefined) return Err(new OwnEmailDomainUnknownError());
    const current = provider.oidc();
    if (current === undefined) return Err(new InvalidIdentityProviderDataError('jit')); // a bridge has no JIT
    const domains = current.jit.allowedDomains.includes(domain) ? current.jit.allowedDomains : [...current.jit.allowedDomains, domain];
    const updated = await this.update.execute({
      actor: command.actor,
      providerId: provider.id,
      displayName: provider.displayName,
      issuer: current.issuer,
      clientId: current.clientId,
      redirectUris: current.redirectUris,
      allowedDomains: current.allowedDomains,
      jit: { enabled: true, allowedDomains: domains },
      ...(command.correlationId === undefined ? {} : { correlationId: command.correlationId }),
    });
    return updated.map(() => ({ domain }));
  }
}
