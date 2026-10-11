import { beforeEach, describe, expect, it } from 'vitest';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeClientKeyFactory } from '../../../../test/fakes/fake-client-key-factory.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { endpointsOf, FakeProviderDiscovery } from '../../../../test/fakes/fake-provider-discovery.js';
import { FakeSecretSealer } from '../../../../test/fakes/fake-secret-sealer.js';
import { InMemoryAgentIdentityProviderRepository } from '../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { IdentityProviderDiscoveryFailedError, IdentityProviderIssuerImmutableError, InvalidIdentityProviderDataError } from '../../domain/identity-provider.errors.js';
import { GOOGLE_ISSUER } from '../../domain/oidc-settings.js';
import { CreateIdentityProvider } from '../create-identity-provider.js';
import type { CreateIdentityProviderCommand } from '../create-identity-provider.js';
import { IdentityProviderAdministrationPolicy } from '../identity-provider-administration.policy.js';
import { ListIdentityProviders } from '../list-identity-providers.js';
import { UpdateIdentityProvider } from '../update-identity-provider.js';
import type { UpdateIdentityProviderCommand } from '../update-identity-provider.js';

const ISSUER = 'https://login.acme.example.com';
const CALLBACK = 'https://acme.desk.example.com/auth/callback';
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const SECRET_CONTEXT = `identity-provider:${TEST_TENANT_ID}:acme-entra:client-secret`;

describe('the administration of OIDC and Google Workspace providers (ADR-0046 §1-§4, §11)', () => {
  let providers: InMemoryAgentIdentityProviderRepository;
  let sealer: FakeSecretSealer;
  let discovery: FakeProviderDiscovery;
  let create: CreateIdentityProvider;
  let update: UpdateIdentityProvider;
  let list: ListIdentityProviders;

  const build = (available = true): void => {
    providers = new InMemoryAgentIdentityProviderRepository();
    sealer = new FakeSecretSealer(available);
    discovery = new FakeProviderDiscovery();
    const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator());
    const [policy, uow] = [new IdentityProviderAdministrationPolicy(), new InMemoryUnitOfWork()];
    create = new CreateIdentityProvider(providers, new InMemoryAgentRepository(), policy, uow, contexts, { sealer, discovery, clientKeys: new FakeClientKeyFactory(), clock: new FakeClock(new Date('2026-06-01T12:00:00.000Z')) });
    update = new UpdateIdentityProvider(providers, policy, uow, contexts, { sealer, discovery, clientKeys: new FakeClientKeyFactory(), clock: new FakeClock(new Date('2026-06-01T12:00:00.000Z')) });
    list = new ListIdentityProviders(providers, policy, new FakeClock(new Date('2026-06-01T12:00:00.000Z')));
  };
  beforeEach(() => build());

  const oidc = (overrides: Partial<CreateIdentityProviderCommand> = {}): CreateIdentityProviderCommand => ({
    actor: admin,
    kind: 'OIDC',
    slug: 'acme-entra',
    displayName: 'Acme staff',
    issuer: ISSUER,
    clientId: 'tasuke-staff',
    clientSecret: 'CANARY-SECRET',
    redirectUris: [CALLBACK],
    ...overrides,
  });
  const google = (overrides: Partial<CreateIdentityProviderCommand> = {}): CreateIdentityProviderCommand =>
    oidc({ kind: 'GOOGLE_WORKSPACE', slug: 'google', issuer: undefined, clientId: '123.apps.googleusercontent.com', allowedDomains: ['acme.example.com'], ...overrides });
  const settingsOf = async (id: string) => (await providers.findById(id)).unwrap().oidc();
  const replace = (providerId: string, overrides: Partial<UpdateIdentityProviderCommand> = {}): UpdateIdentityProviderCommand => ({
    actor: admin, providerId, displayName: 'Acme staff', issuer: ISSUER, clientId: 'tasuke-staff', redirectUris: [CALLBACK], ...overrides,
  });

  it('creates an OIDC provider with its secret sealed for that provider and its endpoints discovered (the default method: client_secret_basic)', async () => {
    const { providerId } = expectOk(await create.execute(oidc()));
    const settings = await settingsOf(providerId);
    expect(settings?.credentials).toEqual({ method: 'client_secret_basic', secret: `sealed(${SECRET_CONTEXT})CANARY-SECRET` });
    expect(settings).toEqual(expect.objectContaining({ ...endpointsOf(ISSUER), clientId: 'tasuke-staff', redirectUris: [CALLBACK], jit: { enabled: false, allowedDomains: [] } }));
    expect(discovery.asked).toEqual([{ issuer: ISSUER, method: 'client_secret_basic' }]);
  });

  it('creates a Google Workspace provider on Google\'s issuer when none is given, discovering it there', async () => {
    const { providerId } = expectOk(await create.execute(google({ clientAuthMethod: 'client_secret_post' })));
    expect((await settingsOf(providerId))?.issuer).toBe(GOOGLE_ISSUER);
    expect(discovery.asked).toEqual([{ issuer: GOOGLE_ISSUER, method: 'client_secret_post' }]);
  });

  it('refuses every OIDC kind when the installation has no master key (409 SECRET_SEALING_NOT_CONFIGURED), before discovery and writing nothing', async () => {
    build(false);
    for (const command of [oidc(), google()]) expectErr(await create.execute(command), SecretSealingNotConfiguredError);
    expect(discovery.asked).toEqual([]);
    expect(await providers.list()).toEqual([]);
  });

  it('still creates a bridge without a master key: nothing of it is secret', async () => {
    build(false);
    expectOk(await create.execute({ actor: admin, kind: 'BRIDGE', slug: 'acme-sso', displayName: 'Acme', issuer: ISSUER, jwksUri: `${ISSUER}/jwks`, ssoUrl: `${ISSUER}/sso` }));
  });

  it('refuses an issuer whose discovery cannot be used, with its reason, writing nothing', async () => {
    discovery.failFor(ISSUER, 'ISSUER_MISMATCH');
    expect(expectErr(await create.execute(oidc()), IdentityProviderDiscoveryFailedError).reason).toBe('ISSUER_MISMATCH');
    expect(await providers.list()).toEqual([]);
  });

  it.each<[string, Partial<CreateIdentityProviderCommand>, string]>([
    ['no client secret', { clientSecret: undefined }, 'clientSecret'],
    ['an empty client secret', { clientSecret: '' }, 'clientSecret'],
    ['no client id', { clientId: undefined }, 'clientId'],
    ['no redirect URI', { redirectUris: undefined }, 'redirectUris'],
    ['no issuer', { issuer: undefined }, 'issuer'],
    ['a key set URL (a bridge field)', { jwksUri: `${ISSUER}/jwks` }, 'jwksUri'],
    ['a sign-in URL (a bridge field)', { ssoUrl: `${ISSUER}/sso` }, 'ssoUrl'],
    ['a slug that is not one (checked before a secret is sealed for it)', { slug: 'Acme Entra' }, 'slug'],
  ])('refuses an OIDC provider with %s, sealing and writing nothing', async (_, overrides, field) => {
    expect(expectErr(await create.execute(oidc(overrides)), InvalidIdentityProviderDataError).field).toBe(field);
    expect(await providers.list()).toEqual([]);
  });

  it('refuses a bridge that carries a field of the OIDC kinds', async () => {
    const error = expectErr(await create.execute({ actor: admin, kind: 'BRIDGE', slug: 'acme-sso', displayName: 'Acme', issuer: ISSUER, jwksUri: `${ISSUER}/jwks`, ssoUrl: `${ISSUER}/sso`, clientSecret: 'x' }), InvalidIdentityProviderDataError);
    expect(error.field).toBe('clientSecret');
  });

  it('lists an OIDC provider with its settings and never its secret', async () => {
    expectOk(await create.execute(oidc()));
    const rows = expectOk(await list.execute({ actor: admin }));
    expect(rows).toEqual([
      expect.objectContaining({
        kind: 'OIDC', issuer: ISSUER, jwksUri: `${ISSUER}/keys`, ssoUrl: null,
        oidc: { clientId: 'tasuke-staff', clientAuthMethod: 'client_secret_basic', redirectUris: [CALLBACK], allowedDomains: [], jit: { enabled: false, allowedDomains: [] }, authorizationEndpoint: `${ISSUER}/authorize`, tokenEndpoint: `${ISSUER}/token` },
      }),
    ]);
    expect(JSON.stringify(rows)).not.toContain('CANARY');
  });

  describe('replacing the settings', () => {
    it('keeps the stored secret when the request sends none (write-only), and seals a new one when it does', async () => {
      const { providerId } = expectOk(await create.execute(oidc()));
      expectOk(await update.execute(replace(providerId, { clientAuthMethod: 'client_secret_post' })));
      expect((await settingsOf(providerId))?.credentials).toEqual({ method: 'client_secret_post', secret: `sealed(${SECRET_CONTEXT})CANARY-SECRET` });
      expectOk(await update.execute(replace(providerId, { clientSecret: 'NEW-SECRET' })));
      expect((await settingsOf(providerId))?.credentials).toEqual({ method: 'client_secret_post', secret: `sealed(${SECRET_CONTEXT})NEW-SECRET` });
    });

    // F43: an edit is built from the provider as the transaction reads it. A secret rotated by another request between this edit's first read and its write survives
    // (or this edit loses with a concurrency conflict): never silently reverted to the secret read before.
    it('never reverts a secret rotated concurrently by another edit', async () => {
      const { providerId } = expectOk(await create.execute(oidc()));
      const findById = providers.findById.bind(providers);
      let raced = false;
      providers.findById = async (id) => {
        const found = await findById(id);
        if (!raced) {
          raced = true;
          expectOk(await update.execute(replace(providerId, { clientSecret: 'ROTATED-SECRET' }))); // commits between the first read and the write of the edit below
        }
        return found;
      };
      const outcome = await update.execute(replace(providerId, { displayName: 'Acme people' }));
      providers.findById = findById;
      const stored = (await providers.findById(providerId)).unwrap();
      expect(stored.oidc()?.credentials).toEqual({ method: 'client_secret_basic', secret: `sealed(${SECRET_CONTEXT})ROTATED-SECRET` });
      if (outcome.isOk()) expect(stored.toSnapshot().displayName).toBe('Acme people');
      else expect(outcome.unwrapErr()).toBeInstanceOf(ConcurrencyError);
    });

    // F57: the conflict names the aggregate by its id, as every ConcurrencyError does, never by the provider's client id.
    it('answers a conflict naming the provider by its id when another edit changed the client authentication meanwhile', async () => {
      const { providerId } = expectOk(await create.execute(oidc()));
      const findById = providers.findById.bind(providers);
      let raced = false;
      providers.findById = async (id) => {
        const found = await findById(id);
        if (!raced) {
          raced = true;
          expectOk(await update.execute(replace(providerId, { clientAuthMethod: 'client_secret_post' })));
        }
        return found;
      };
      const conflict = expectErr(await update.execute(replace(providerId, { displayName: 'Acme people' })), ConcurrencyError);
      providers.findById = findById;
      expect(conflict.message).toBe(`AgentIdentityProvider ${providerId} was modified concurrently`);
    });

    // F45: an edit never depends on the discovery. The issuer never changes, so the document is read again only when what it must allow changes (the client
    // authentication method); its staleness is the sign-in's business (F41). An outage of the issuer blocks no other edit.
    it.each<[string, Partial<UpdateIdentityProviderCommand>]>([
      ['a new display name', { displayName: 'Acme people' }],
      ['a rotated secret', { clientSecret: 'NEW-SECRET' }],
      ['JIT turned on', { jit: { enabled: true, allowedDomains: ['acme.example.com'] } }],
    ])('edits %s without reading the discovery, even while the issuer is down, keeping the endpoints and when they were read', async (_, change) => {
      const { providerId } = expectOk(await create.execute(oidc()));
      const before = await settingsOf(providerId);
      discovery.failFor(ISSUER, 'UNREACHABLE');
      expectOk(await update.execute(replace(providerId, change)));
      expect(discovery.asked).toHaveLength(1); // the creation's
      const after = await settingsOf(providerId);
      expect([after?.tokenEndpoint, after?.discoveredAt]).toEqual([before?.tokenEndpoint, before?.discoveredAt]);
    });

    it('reads the discovery again when the client authentication method changes (the issuer must allow it), and refuses the change when it cannot be read', async () => {
      const { providerId } = expectOk(await create.execute(oidc()));
      expectOk(await update.execute(replace(providerId, { clientAuthMethod: 'client_secret_post' })));
      expect(discovery.asked.map((asked) => asked.method)).toEqual(['client_secret_basic', 'client_secret_post']);
      discovery.failFor(ISSUER, 'UNREACHABLE');
      expect(expectErr(await update.execute(replace(providerId, { clientAuthMethod: 'client_secret_basic' })), IdentityProviderDiscoveryFailedError).reason).toBe('UNREACHABLE');
    });

    it('keeps the issuer for ever (409), and refuses bridge fields on an OIDC provider', async () => {
      const { providerId } = expectOk(await create.execute(oidc()));
      expectErr(await update.execute(replace(providerId, { issuer: 'https://login.other.example.com' })), IdentityProviderIssuerImmutableError);
      expect(expectErr(await update.execute(replace(providerId, { ssoUrl: `${ISSUER}/sso` })), InvalidIdentityProviderDataError).field).toBe('ssoUrl');
    });

    it('refuses to replace an OIDC provider\'s settings once the master key is gone', async () => {
      const { providerId } = expectOk(await create.execute(oidc()));
      const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator());
      const withoutKey = new UpdateIdentityProvider(providers, new IdentityProviderAdministrationPolicy(), new InMemoryUnitOfWork(), contexts, { sealer: new FakeSecretSealer(false), discovery, clientKeys: new FakeClientKeyFactory(), clock: new FakeClock(new Date('2026-06-01T12:00:00.000Z')) });
      expectErr(await withoutKey.execute(replace(providerId)), SecretSealingNotConfiguredError);
    });

    it('requires all the settings of a bridge (a PUT): a missing key set URL is invalid, not kept', async () => {
      const { providerId } = expectOk(await create.execute({ actor: admin, kind: 'BRIDGE', slug: 'acme-sso', displayName: 'Acme', issuer: ISSUER, jwksUri: `${ISSUER}/jwks`, ssoUrl: `${ISSUER}/sso` }));
      expect(expectErr(await update.execute({ actor: admin, providerId, displayName: 'Acme', issuer: ISSUER, ssoUrl: `${ISSUER}/sso` }), InvalidIdentityProviderDataError).field).toBe('jwksUri');
    });
  });
});
