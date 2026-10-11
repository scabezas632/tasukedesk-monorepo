import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentIdentityProviderRepository } from '../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { AgentIdentityProvider } from '../../domain/agent-identity-provider.js';
import { NO_JIT } from '../../domain/oidc-settings.js';
import { ListSignInOptions } from '../list-sign-in-options.js';

const ISSUER = 'https://login.acme.example.com';

/** F63: what the login page offers, before anybody is signed in: the enabled providers of the organization by slug, name and kind, nothing of their configuration. */
describe('ListSignInOptions (F63)', () => {
  let ctx: DomainContext;
  let providers: InMemoryAgentIdentityProviderRepository;
  let options: ListSignInOptions;

  beforeEach(() => {
    ctx = new DefaultDomainContextFactory(new FakeClock(TTL_SAFE_EPOCH), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    providers = new InMemoryAgentIdentityProviderRepository();
    options = new ListSignInOptions(providers);
  });

  const save = async (provider: AgentIdentityProvider): Promise<AgentIdentityProvider> => {
    expectOk(await providers.save(provider));
    return (await providers.findById(provider.id)).unwrap();
  };

  // F68: a bridge's `ssoUrl` is where its users are sent to sign in, public by nature: the login page needs it for the button. An OIDC kind has none.
  it('lists the enabled providers by slug, display name and kind only (and a bridge\'s ssoUrl), oldest first', async () => {
    await save(expectOk(AgentIdentityProvider.create({ slug: 'acme-sso', displayName: 'Acme SSO', issuer: ISSUER, jwksUri: `${ISSUER}/jwks`, ssoUrl: `${ISSUER}/sso` }, ctx)));
    await save(expectOk(AgentIdentityProvider.createOidc({
      kind: 'OIDC', slug: 'acme-entra', displayName: 'Acme Entra', issuer: 'https://entra.acme.example.com', clientId: 'tasuke', credentials: { method: 'client_secret_basic', secret: 's' as SealedSecret },
      redirectUris: ['https://acme.desk.example.com/cb'], allowedDomains: [], jit: NO_JIT,
      endpoints: { authorizationEndpoint: 'https://entra.acme.example.com/a', tokenEndpoint: 'https://entra.acme.example.com/t', jwksUri: 'https://entra.acme.example.com/k' },
    }, ctx)));
    const disabled = await save(expectOk(AgentIdentityProvider.create({ slug: 'old-sso', displayName: 'Old SSO', issuer: 'https://old.acme.example.com', jwksUri: 'https://old.acme.example.com/jwks', ssoUrl: 'https://old.acme.example.com/sso' }, ctx)));
    expectOk(disabled.disable(ctx));
    expectOk(await providers.save(disabled));
    expect(await options.execute({ tenantId: TEST_TENANT_ID })).toEqual([
      { slug: 'acme-sso', displayName: 'Acme SSO', kind: 'BRIDGE', ssoUrl: `${ISSUER}/sso` },
      { slug: 'acme-entra', displayName: 'Acme Entra', kind: 'OIDC' },
    ]);
  });

  // F77: a bridge of the environment shows the name its entry gives, and its button only when the entry names where to send the browser.
  it('lists a bridge of the environment with the name and the sso url of its entry, and without an sso url when the entry has none', async () => {
    await save(expectOk(AgentIdentityProvider.fromEnvironment({ slug: 'dev-idp', displayName: 'Desarrollo', issuer: 'http://127.0.0.1:4010', jwksUri: 'http://127.0.0.1:4010/jwks', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso', requireJti: true, maxTokenAgeSeconds: 60 }, ctx)));
    await save(expectOk(AgentIdentityProvider.fromEnvironment({ slug: 'plain-idp', issuer: 'http://localhost:4011', jwksUri: 'http://localhost:4011/jwks', requireJti: true, maxTokenAgeSeconds: 60 }, ctx)));
    expect(await options.execute({ tenantId: TEST_TENANT_ID })).toEqual([
      { slug: 'dev-idp', displayName: 'Desarrollo', kind: 'BRIDGE', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' },
      { slug: 'plain-idp', displayName: 'plain-idp', kind: 'BRIDGE' },
    ]);
  });

  it('lists nothing for an organization without enabled providers', async () => {
    expect(await options.execute({ tenantId: TEST_TENANT_ID })).toEqual([]);
  });
});
