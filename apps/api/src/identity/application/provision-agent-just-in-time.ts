import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { DomainError } from '../../shared/kernel/domain-error.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import type { Result } from '../../shared/kernel/result.js';
import { IdentityAlreadyLinkedError, InvalidAgentDataError } from '../domain/identity.errors.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Agent, isValidDisplayName, truncateDisplayName } from '../domain/agent.js';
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
 * Why JIT decided what it did (F51): a constant for the log, with the provider slug. Never the e-mail, the name or the subject. `INVALID_CLAIMS` (F61): what the provider
 * vouched for is data no agent can hold (an address with a space, one too long), logged with the field it was.
 */
export type JitOutcome = 'PROVISIONED' | 'JOINED_CONCURRENT' | 'DISABLED' | 'EMAIL_NOT_VERIFIED' | 'DOMAIN_NOT_ALLOWED' | 'IDENTITY_TAKEN' | 'INVALID_CLAIMS';

/**
 * The verified domain of a sign-in that JIT may provision (ADR-0046 §13, F51), or why there is none. The e-mail must be verified by the provider whatever the kind, so an
 * unverified address is never stored: Google Workspace then answers its `hd` (the Workspace the account belongs to, checked against the provider's domains before this),
 * a generic OIDC provider the domain of the e-mail. Compared, never logged. Never asked for GOOGLE (personal accounts), where JIT is not available (F60).
 */
export function provisionableDomainOf(settings: OidcSettings, claims: IdTokenClaims): { readonly domain: string } | { readonly refused: 'EMAIL_NOT_VERIFIED' | 'DOMAIN_NOT_ALLOWED' } {
  if (!claims.emailVerified || claims.email === undefined) return { refused: 'EMAIL_NOT_VERIFIED' };
  const domain = settings.kind === ProviderKind.GOOGLE_WORKSPACE ? claims.hostedDomain?.toLowerCase() : emailDomainOf(claims.email);
  return domain === undefined ? { refused: 'DOMAIN_NOT_ALLOWED' } : { domain };
}

/**
 * The name of a provisioned agent (F51): the `name` claim unless it is blank or no valid display name (a control or format character, ADR-0102 §3), else the local
 * part of the e-mail under the same rule, else the provider (a slug, always valid).
 */
export function displayNameOf(claims: IdTokenClaims, provider: string): string {
  const trimmed = claims.name?.trim();
  const name = trimmed === undefined ? undefined : truncateDisplayName(trimmed).trim();
  if (name !== undefined && isValidDisplayName(name)) return name;
  const local = claims.email?.split('@')[0]?.trim();
  return local !== undefined && isValidDisplayName(local) ? local : provider;
}

const admittedOf = (agentId: string, provider: string, subject: string): AdmittedAgent => ({ agentId, tenantAdmin: false, memberships: [], provider, subject, release: async () => Promise.resolve() });

/**
 * ADR-0046 §13: the ACTIVE agent of the organization that holds the identity or, when the provider has JIT on and the verified domain is allowed, a new agent with NO roles and
 * NO teams linked to it, recorded by the system in one unit of work. An identity some agent already holds (a DEACTIVATED one included) is never provisioned again: the
 * directory keeps the identity unique in the organization, so the agent is not revived and the sign-in is refused. Of two first sign-ins of one person at once, one creates
 * the agent and the other finds it. F51: every decision of JIT is logged with its outcome (a constant) and the provider only; the expected refusals stay the generic 401,
 * claims the new agent cannot hold among them (F61), while what is not expected (an error the store did not promise, a store that cannot answer) fails the sign-in as the
 * fault it is.
 */
export function jitAgentOf(agents: AgentByIdentityQuery, store: Pick<AgentRepository, 'save'>, unitOfWork: UnitOfWork, contexts: DomainContextFactory, logger: AppLogger): AgentOfIdentity {
  return async ({ provider, settings, claims, tenantId }) => {
    const existing = await agents.findActive(provider.slug, claims.subject);
    if (existing.isSome()) return { ...existing.unwrap(), provider: provider.slug, subject: claims.subject, release: async () => Promise.resolve() };
    const decided = (outcome: JitOutcome, level: 'info' | 'warn' = 'warn', fields: Readonly<Record<string, string>> = {}): void =>
      logger[level]('jit_provisioning', { provider: provider.slug, outcome, ...fields });
    // F60: never on GOOGLE (personal accounts), whatever is stored: the kind refuses JIT, and a consumer account proves no membership of the organization.
    if (!settings.jit.enabled || settings.kind === ProviderKind.GOOGLE) {
      decided('DISABLED', 'info');
      return null;
    }
    const verified = provisionableDomainOf(settings, claims);
    if ('refused' in verified) {
      decided(verified.refused);
      return null;
    }
    if (!settings.jit.allowedDomains.includes(verified.domain)) {
      decided('DOMAIN_NOT_ALLOWED');
      return null;
    }
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: JIT_PROVISIONING_REASON } });
    const identity = { provider: provider.slug, subject: claims.subject };
    const created = await unitOfWork.run(async (): Promise<Result<Agent, InvalidAgentDataError | IdentityAlreadyLinkedError | ConcurrencyError>> => {
      const agent = Agent.provision({ displayName: displayNameOf(claims, provider.slug), email: claims.email, identity }, ctx);
      if (agent.isErr()) return agent;
      const saved = await store.save(agent.unwrap());
      if (saved.isErr()) return saved;
      return agent;
    });
    if (created.isOk()) {
      decided('PROVISIONED', 'info');
      return admittedOf(created.unwrap().id, provider.slug, claims.subject);
    }
    const error: DomainError = created.unwrapErr(); // wider than the store promises: what it did not promise is a fault below
    if (error instanceof InvalidAgentDataError) {
      // F61: the claims made data no agent can hold. The provider vouched for it, but it is input all the same: refused like any other, by the field (a closed name).
      decided('INVALID_CLAIMS', 'warn', { field: error.field });
      return null;
    }
    if (!(error instanceof IdentityAlreadyLinkedError) && !(error instanceof ConcurrencyError)) {
      // Not a refusal: an error the store did not promise. A fault of this sign-in, never hidden behind the generic 401.
      logger.error('jit_provisioning_failed', { provider: provider.slug, code: error.code });
      throw error;
    }
    // The identity is held after all: by an agent another sign-in just created (then it is active and found) or by a deactivated one (never revived).
    const winner = await agents.findActive(provider.slug, claims.subject);
    if (winner.isNone()) {
      decided('IDENTITY_TAKEN');
      return null;
    }
    decided('JOINED_CONCURRENT', 'info');
    return { ...winner.unwrap(), provider: provider.slug, subject: claims.subject, release: async () => Promise.resolve() };
  };
}
