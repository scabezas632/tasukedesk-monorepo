import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import type { IdentityAlreadyLinkedError, InvalidAgentDataError } from '../domain/identity.errors.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Agent } from '../domain/agent.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import { ProviderKind } from '../domain/agent-identity-provider.js';
import type { OidcSettings } from '../domain/agent-identity-provider.js';
import { emailDomainOf } from '../domain/oidc-settings.js';
import type { AdmittedAgent } from './admit-agent-identity.js';
import type { AgentOfIdentity } from './complete-oidc-sign-in.js';
import type { AgentByIdentityQuery } from './ports/agent-by-identity.query.js';
import type { IdTokenClaims } from './ports/oidc-sign-in.js';

/** Who records a provisioning: the system, on behalf of the organization's own configuration (ADR-0046 §13). Never the person who signed in: nobody grants themselves an account. */
export const JIT_PROVISIONING_REASON = 'jit-provisioning';

/**
 * The verified domain of a sign-in that JIT may provision (ADR-0046 §13), or `undefined`: Google Workspace's `hd` (the Workspace the account belongs to, checked against the
 * provider's domains before this), a generic OIDC provider's e-mail domain only when the provider says the e-mail is verified. Compared, never logged.
 */
export function provisionableDomainOf(settings: OidcSettings, claims: IdTokenClaims): string | undefined {
  if (settings.kind === ProviderKind.GOOGLE_WORKSPACE) return claims.hostedDomain?.toLowerCase();
  return claims.emailVerified && claims.email !== undefined ? emailDomainOf(claims.email) : undefined;
}

const admittedOf = (agentId: string, provider: string, subject: string): AdmittedAgent => ({ agentId, tenantAdmin: false, memberships: [], provider, subject, release: async () => Promise.resolve() });

/**
 * ADR-0046 §13: the ACTIVE agent of the organization that holds the identity or, when the provider has JIT on and the verified domain is allowed, a new agent with NO roles and
 * NO teams linked to it, recorded by the system in one unit of work. An identity some agent already holds (a DEACTIVATED one included) is never provisioned again: the
 * directory keeps the identity unique in the organization, so the agent is not revived and the sign-in is refused. Of two first sign-ins of one person at once, one creates
 * the agent and the other finds it.
 */
export function jitAgentOf(agents: AgentByIdentityQuery, store: Pick<AgentRepository, 'save'>, unitOfWork: UnitOfWork, contexts: DomainContextFactory): AgentOfIdentity {
  return async ({ provider, settings, claims, tenantId }) => {
    const existing = await agents.findActive(provider.slug, claims.subject);
    if (existing.isSome()) return { ...existing.unwrap(), provider: provider.slug, subject: claims.subject, release: async () => Promise.resolve() };
    const domain = provisionableDomainOf(settings, claims);
    if (!settings.jit.enabled || domain === undefined || !settings.jit.allowedDomains.includes(domain)) return null;
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: JIT_PROVISIONING_REASON } });
    const identity = { provider: provider.slug, subject: claims.subject };
    const created = await unitOfWork.run(async (): Promise<Result<Agent, InvalidAgentDataError | IdentityAlreadyLinkedError | ConcurrencyError>> => {
      const agent = Agent.provision({ displayName: claims.name ?? claims.email?.split('@')[0] ?? provider.slug, email: claims.email, identity }, ctx);
      if (agent.isErr()) return agent;
      const saved = await store.save(agent.unwrap());
      if (saved.isErr()) return saved;
      return agent;
    });
    if (created.isOk()) return admittedOf(created.unwrap().id, provider.slug, claims.subject);
    // The identity is held after all: by an agent another sign-in just created (then it is active and found) or by a deactivated one (never revived).
    const winner = await agents.findActive(provider.slug, claims.subject);
    return winner.isSome() ? { ...winner.unwrap(), provider: provider.slug, subject: claims.subject, release: async () => Promise.resolve() } : null;
  };
}
