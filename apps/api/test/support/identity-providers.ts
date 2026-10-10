import { AgentIdentityProvider } from '../../src/identity/domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../../src/identity/domain/agent-identity-provider.repository.js';
import { AGENT_IDENTITY_PROVIDER_REPOSITORY } from '../../src/identity/identity.tokens.js';
import type { TenantContext } from '../../src/shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import type { DomainContextFactory } from '../../src/shared/kernel/domain-context.js';
import type { TenantId } from '../../src/shared/kernel/tenant-id.js';
import { DOMAIN_CONTEXT_FACTORY } from '../../src/shared/shared.tokens.js';
import type { TestApp } from './app.js';
import { expectOk } from './result.js';

/**
 * A BRIDGE provider an organization configured (ADR-0046), stored in `tenantId` as its TENANT_ADMIN would: what a tenant other than the default one needs before any of its
 * agents can sign in (the providers of `AGENT_IDENTITY_PROVIDERS` are the default tenant's only). The key set URL is never fetched by the tests: they verify with local keys.
 */
export async function configureProvider(app: TestApp, tenantId: TenantId, slug: string, issuer: string): Promise<AgentIdentityProvider> {
  return app.get<TenantContext>(TENANT_CONTEXT).run(tenantId, async () => {
    const ctx = app.get<DomainContextFactory>(DOMAIN_CONTEXT_FACTORY).create({ actor: { type: 'SYSTEM', tenantId, reason: 'test' } });
    const provider = expectOk(AgentIdentityProvider.create({ slug, displayName: `Staff of ${slug}`, issuer, jwksUri: `${issuer}/jwks`, ssoUrl: `${issuer}/sso` }, ctx));
    expectOk(await app.get<AgentIdentityProviderRepository>(AGENT_IDENTITY_PROVIDER_REPOSITORY).save(provider));
    return provider;
  });
}
