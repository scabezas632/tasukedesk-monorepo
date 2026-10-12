import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeClientKeyFactory } from '../../../../test/fakes/fake-client-key-factory.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeProviderDiscovery } from '../../../../test/fakes/fake-provider-discovery.js';
import { FakeSecretSealer } from '../../../../test/fakes/fake-secret-sealer.js';
import { InMemoryAgentIdentityProviderRepository } from '../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Agent } from '../../domain/agent.js';
import { AgentIdentityProvider } from '../../domain/agent-identity-provider.js';
import { IdentityProviderManagedByEnvironmentError, InvalidIdentityProviderDataError } from '../../domain/identity-provider.errors.js';
import { InsufficientRoleError, OwnEmailDomainUnknownError } from '../../domain/identity.errors.js';
import { CreateIdentityProvider } from '../create-identity-provider.js';
import type { CreateIdentityProviderCommand } from '../create-identity-provider.js';
import { EnableJustInTimeForOwnDomain, ownEmailDomainOf } from '../enable-just-in-time-for-own-domain.js';
import { IdentityProviderAdministrationPolicy } from '../identity-provider-administration.policy.js';
import { UpdateIdentityProvider } from '../update-identity-provider.js';

const ISSUER = 'https://login.acme.example.com';
const CALLBACK = 'https://desk.acme.example.com/auth/oidc/callback';
const NOW = new Date('2026-10-12T12:00:00.000Z');

/** SP-13d, «Primeros pasos»: one click turns on just-in-time sign-in for the e-mail domain of the administrator who clicks, through the provider's usual edit. */
describe('EnableJustInTimeForOwnDomain', () => {
  let agents: InMemoryAgentRepository;
  let providers: InMemoryAgentIdentityProviderRepository;
  let create: CreateIdentityProvider;
  let enable: EnableJustInTimeForOwnDomain;
  const contexts = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator());

  beforeEach(() => {
    agents = new InMemoryAgentRepository();
    providers = new InMemoryAgentIdentityProviderRepository();
    const [policy, uow] = [new IdentityProviderAdministrationPolicy(), new InMemoryUnitOfWork()];
    const ports = { sealer: new FakeSecretSealer(true), discovery: new FakeProviderDiscovery(), clientKeys: new FakeClientKeyFactory(), clock: new FakeClock(NOW) };
    create = new CreateIdentityProvider(providers, agents, policy, uow, contexts, ports);
    enable = new EnableJustInTimeForOwnDomain(agents, providers, policy, new UpdateIdentityProvider(providers, policy, uow, contexts, ports));
  });

  const anAdmin = async (email: string | undefined, tenantAdmin = true): Promise<ActorRef> => {
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const agent = expectOk(Agent.register({ displayName: 'Installer', email, tenantAdmin }, ctx));
    expectOk(await agents.save(agent));
    return { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: agent.id, tenantAdmin, memberships: [], teamIds: [] };
  };
  const aProvider = async (actor: ActorRef, overrides: Partial<CreateIdentityProviderCommand> = {}): Promise<string> =>
    expectOk(
      await create.execute({ actor, kind: 'OIDC', slug: 'acme-sso', displayName: 'Acme staff', issuer: ISSUER, clientId: 'tasuke', clientSecret: 'CANARY', redirectUris: [CALLBACK], ...overrides }),
    ).providerId;
  const jitOf = async (providerId: string) => (await providers.findById(providerId)).unwrap().oidc()?.jit;

  it('turns JIT on for the domain of the administrator, keeping the rest of the provider as it was', async () => {
    const admin = await anAdmin('Ana@Acme.Example.com');
    const providerId = await aProvider(admin);
    const before = (await providers.findById(providerId)).unwrap().oidc();

    expect(expectOk(await enable.execute({ actor: admin, providerId }))).toEqual({ domain: 'acme.example.com' });

    const after = (await providers.findById(providerId)).unwrap().oidc();
    expect(after).toEqual({ ...before, jit: { enabled: true, allowedDomains: ['acme.example.com'] } });
  });

  it('adds the domain to the domains JIT already had, once', async () => {
    const admin = await anAdmin('ana@acme.example.com');
    const providerId = await aProvider(admin, { jit: { enabled: false, allowedDomains: ['acme.example.org'] } });

    expectOk(await enable.execute({ actor: admin, providerId }));
    expectOk(await enable.execute({ actor: admin, providerId }));

    expect(await jitOf(providerId)).toEqual({ enabled: true, allowedDomains: ['acme.example.org', 'acme.example.com'] });
  });

  it('turns it on in a Google Workspace provider whose domains hold the administrator\'s', async () => {
    const admin = await anAdmin('ana@acme.example.com');
    const providerId = await aProvider(admin, { kind: 'GOOGLE_WORKSPACE', slug: 'google', issuer: undefined, allowedDomains: ['acme.example.com'] });

    expectOk(await enable.execute({ actor: admin, providerId }));

    expect(await jitOf(providerId)).toEqual({ enabled: true, allowedDomains: ['acme.example.com'] });
  });

  it.each<[string, string, Partial<CreateIdentityProviderCommand>]>([
    ['a public e-mail domain (anybody opens an account there)', 'ana@gmail.com', {}],
    ['a Workspace provider that does not admit the domain', 'ana@other.example.com', { kind: 'GOOGLE_WORKSPACE', slug: 'google', issuer: undefined, allowedDomains: ['acme.example.com'] }],
    ['personal Google accounts (ADR-0047)', 'ana@acme.example.com', { kind: 'GOOGLE', slug: 'google', issuer: undefined }],
  ])('refuses %s through the provider\'s own rules (422 jit), changing nothing', async (_, email, overrides) => {
    const admin = await anAdmin(email);
    const providerId = await aProvider(admin, overrides);

    expect(expectErr(await enable.execute({ actor: admin, providerId }), InvalidIdentityProviderDataError).field).toBe('jit');
    expect((await jitOf(providerId))?.enabled).toBe(false);
  });

  it('refuses a bridge provider, which has no JIT', async () => {
    const admin = await anAdmin('ana@acme.example.com');
    const providerId = await aProvider(admin, { kind: 'BRIDGE', clientId: undefined, clientSecret: undefined, redirectUris: undefined, jwksUri: `${ISSUER}/jwks`, ssoUrl: `${ISSUER}/sso` });

    expect(expectErr(await enable.execute({ actor: admin, providerId }), InvalidIdentityProviderDataError).field).toBe('jit');
  });

  it('refuses an administrator whose account has no e-mail (409 OWN_EMAIL_DOMAIN_UNKNOWN), and anybody who is not one', async () => {
    const admin = await anAdmin(undefined);
    const providerId = await aProvider(admin);
    const agent = await anAdmin('bob@acme.example.com', false);

    expectErr(await enable.execute({ actor: admin, providerId }), OwnEmailDomainUnknownError);
    expectErr(await enable.execute({ actor: agent, providerId }), InsufficientRoleError);
  });

  it('leaves a provider of the environment to the environment (409)', async () => {
    const admin = await anAdmin('ana@acme.example.com');
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const seeded = expectOk(AgentIdentityProvider.fromEnvironment({ slug: 'dev-idp', issuer: 'http://localhost:4010', jwksUri: 'http://localhost:4010/jwks', requireJti: true, maxTokenAgeSeconds: 60 }, ctx));
    expectOk(await providers.save(seeded));

    expectErr(await enable.execute({ actor: admin, providerId: seeded.id }), IdentityProviderManagedByEnvironmentError);
  });

  it('says the e-mail domain of an administrator, never the address', async () => {
    const admin = await anAdmin('Ana@Acme.Example.com');
    expect(await ownEmailDomainOf(agents, admin)).toBe('acme.example.com');
    expect(await ownEmailDomainOf(agents, await anAdmin(undefined))).toBeUndefined();
  });
});
