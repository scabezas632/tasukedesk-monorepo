import type { AgentAdmission } from '../../src/identity/application/admit-agent-identity.js';
import type { AgentByIdentityQuery } from '../../src/identity/application/ports/agent-by-identity.query.js';
import type { ExternalTokenVerifier } from '../../src/identity/application/ports/agent-tokens.js';
import { AgentIdentityProvider } from '../../src/identity/domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../../src/identity/domain/agent-identity-provider.repository.js';
import type { AppLogger } from '../../src/shared/application/app-logger.js';
import type { RateLimiter } from '../../src/shared/application/rate-limiter.js';
import { DefaultDomainContextFactory } from '../../src/shared/kernel/domain-context.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { FakeClock } from '../fakes/fake-clock.js';
import { FakeIdGenerator } from '../fakes/fake-id-generator.js';
import { UnlimitedRateLimiter } from '../fakes/fake-rate-limiter.js';
import { TEST_TENANT_ID } from './tenant.js';

type EnabledProviders = Pick<AgentIdentityProviderRepository, 'findEnabled' | 'findEnabledOf' | 'findBySlug'>;

/** An installation provider as `AGENT_IDENTITY_PROVIDERS` would bring it: a bridge with a jti and a minute of life unless told otherwise. */
export interface TestProvider {
  readonly slug: string;
  readonly issuer: string;
  readonly requireJti?: boolean;
  readonly maxTokenAgeSeconds?: number;
}

const optionOf = <T>(value: T | undefined): Option<T> => (value === undefined ? None : Some(value));

const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

/** The enabled providers of the organization of a sign-in, without a store (the use case only asks for them). */
export function enabledProviders(...providers: TestProvider[]): EnabledProviders {
  const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const built = providers.map(({ slug, issuer, requireJti = true, maxTokenAgeSeconds = 60 }) => {
    const created = AgentIdentityProvider.fromEnvironment({ slug, issuer, jwksUri: `${issuer}/jwks`, requireJti, maxTokenAgeSeconds }, ctx);
    if (created.isErr()) throw created.unwrapErr();
    return created.unwrap();
  });
  return { findEnabled: () => Promise.resolve(built), findEnabledOf: () => Promise.resolve(built), findBySlug: (slug) => Promise.resolve(optionOf(built.find((provider) => provider.slug === slug))) };
}

/** The admission of a sign-in for a use case test: the providers default to none (a stub verifier does not look at them), the budget to unlimited. */
export function admissionOf(parts: {
  readonly verifier: ExternalTokenVerifier;
  readonly agents: AgentByIdentityQuery;
  readonly providers?: EnabledProviders;
  readonly identityLimiter?: RateLimiter;
  readonly logger?: AppLogger;
}): AgentAdmission {
  return { verifier: parts.verifier, agents: parts.agents, providers: parts.providers ?? enabledProviders(), identityLimiter: parts.identityLimiter ?? new UnlimitedRateLimiter(), logger: parts.logger };
}
