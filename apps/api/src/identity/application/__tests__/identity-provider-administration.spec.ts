import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeClientKeyFactory } from '../../../../test/fakes/fake-client-key-factory.js';
import { FakeProviderDiscovery } from '../../../../test/fakes/fake-provider-discovery.js';
import { FakeSecretSealer } from '../../../../test/fakes/fake-secret-sealer.js';
import { FakeSessionTokens } from '../../../../test/fakes/fake-session-tokens.js';
import { InMemoryAgentIdentityProviderRepository } from '../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { InMemoryAgentSessionRepository } from '../../../../test/in-memory/in-memory-agent-session.repository.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Agent } from '../../domain/agent.js';
import { AgentIdentityProvider } from '../../domain/agent-identity-provider.js';
import { MAX_PROVIDERS_PER_TENANT } from '../../domain/agent-identity-provider.repository.js';
import { AgentSession } from '../../domain/agent-session.js';
import {
  IdentityProviderIssuerImmutableError,
  IdentityProviderIssuerTakenError,
  IdentityProviderLimitReachedError,
  IdentityProviderManagedByEnvironmentError,
  IdentityProviderNotFoundError,
  IdentityProviderSlugTakenError,
  InvalidIdentityProviderDataError,
  LastAdminSignInProviderError,
} from '../../domain/identity-provider.errors.js';
import { InsufficientRoleError } from '../../domain/identity.errors.js';
import { IdentityProviderAdministrationPolicy } from '../identity-provider-administration.policy.js';
import { CreateIdentityProvider } from '../create-identity-provider.js';
import type { CreateIdentityProviderCommand } from '../create-identity-provider.js';
import { DeleteIdentityProvider } from '../delete-identity-provider.js';
import { ListIdentityProviders } from '../list-identity-providers.js';
import { SetIdentityProviderEnabled } from '../set-identity-provider-enabled.js';
import { UpdateIdentityProvider } from '../update-identity-provider.js';

const ADMIN_ID = '00000000-0000-7000-8000-00000000ad01';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const UNKNOWN = '00000000-0000-7000-8000-0000000000ff';

describe('the administration of an organization\'s identity providers (ADR-0046 §11)', () => {
  let providers: InMemoryAgentIdentityProviderRepository;
  let agents: InMemoryAgentRepository;
  let sessions: InMemoryAgentSessionRepository;
  /** The five use cases, by what they do. */
  let administration: {
    list: ListIdentityProviders['execute'];
    create: CreateIdentityProvider['execute'];
    update: UpdateIdentityProvider['execute'];
    setEnabled: SetIdentityProviderEnabled['execute'];
    delete: DeleteIdentityProvider['execute'];
  };
  let ctx: DomainContext;
  const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin: true, memberships: [], teamIds: [] };
  const tokens = new FakeSessionTokens();

  beforeEach(() => {
    providers = new InMemoryAgentIdentityProviderRepository();
    agents = new InMemoryAgentRepository();
    sessions = new InMemoryAgentSessionRepository();
    const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator());
    ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const [policy, uow] = [new IdentityProviderAdministrationPolicy(), new InMemoryUnitOfWork()];
    const list = new ListIdentityProviders(providers, policy, new FakeClock(new Date('2026-06-01T12:00:00.000Z')));
    const oidcPorts = { sealer: new FakeSecretSealer(), discovery: new FakeProviderDiscovery(), clientKeys: new FakeClientKeyFactory(), clock: new FakeClock(new Date('2026-06-01T12:00:00.000Z')) };
    const create = new CreateIdentityProvider(providers, agents, policy, uow, contexts, oidcPorts);
    const update = new UpdateIdentityProvider(providers, policy, uow, contexts, oidcPorts);
    const setEnabled = new SetIdentityProviderEnabled(providers, agents, sessions, policy, uow, contexts);
    const remove = new DeleteIdentityProvider(providers, agents, sessions, policy, uow, contexts);
    administration = { list: (q) => list.execute(q), create: (c) => create.execute(c), update: (c) => update.execute(c), setEnabled: (c) => setEnabled.execute(c), delete: (c) => remove.execute(c) };
  });

  const bridge = (overrides: Partial<CreateIdentityProviderCommand> = {}): CreateIdentityProviderCommand => ({
    actor: admin,
    kind: 'BRIDGE',
    slug: 'acme-sso',
    displayName: 'Acme staff',
    issuer: 'https://login.acme.example.com',
    jwksUri: 'https://login.acme.example.com/jwks',
    ssoUrl: 'https://login.acme.example.com/sso',
    ...overrides,
  });
  const created = async (overrides: Partial<CreateIdentityProviderCommand> = {}): Promise<string> => expectOk(await administration.create(bridge(overrides))).providerId;
  const fromEnvironment = async (slug = 'dev-idp'): Promise<string> => {
    const provider = expectOk(AgentIdentityProvider.fromEnvironment({ slug, issuer: 'http://localhost:4010', jwksUri: 'http://localhost:4010/jwks', requireJti: true, maxTokenAgeSeconds: 60 }, ctx));
    expectOk(await providers.save(provider));
    return provider.id;
  };
  /** An active tenant admin (or not) who signs in through these providers. */
  const anAdminThrough = async (slugs: readonly string[], options: { tenantAdmin?: boolean; active?: boolean } = {}): Promise<string> => {
    const agent = expectOk(Agent.register({ displayName: 'Someone', tenantAdmin: options.tenantAdmin ?? true }, ctx));
    for (const slug of slugs) expectOk(agent.linkIdentity({ provider: slug, subject: `${agent.id}-at-${slug}` }, ctx));
    if (options.active === false) expectOk(agent.deactivate(ctx));
    expectOk(await agents.save(agent));
    return agent.id;
  };
  const sessionThrough = async (provider: string, agentId: string): Promise<AgentSession> => {
    const session = expectOk(AgentSession.open({ agentId, provider, subject: `subject-at-${provider}`, tokenHash: tokens.generate().hash }, { maxSeconds: 36_000, idleSeconds: 7_200 }, ctx));
    expectOk(await sessions.save(session));
    return session;
  };
  const stateOf = async (id: string) => (await providers.findById(id)).unwrap().toSnapshot();

  describe('who may', () => {
    const notAdmins: ReadonlyArray<[string, ActorRef]> = [
      ['a PRODUCT_ADMIN', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] }],
      ['a service', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: UNKNOWN, scopes: ['tickets:read'] }],
      ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: UNKNOWN, productId: PRODUCT, companyScope: false }],
    ];

    it.each(notAdmins)('refuses %s every action with INSUFFICIENT_ROLE (TENANT_ADMIN), before anything is read or written', async (_, actor) => {
      const id = await created();
      const before = providers.outbox.length;
      for (const result of [
        await administration.list({ actor }),
        await administration.create(bridge({ actor, slug: 'other' })),
        await administration.update({ actor, providerId: id, displayName: 'X', issuer: 'https://x.example.com', jwksUri: 'https://x.example.com/jwks', ssoUrl: 'https://x.example.com/sso' }),
        await administration.setEnabled({ actor, providerId: id, enabled: false }),
        await administration.delete({ actor, providerId: id }),
        await administration.delete({ actor, providerId: UNKNOWN }), // not found is no oracle for outsiders
      ]) {
        expect(expectErr(result, InsufficientRoleError).required).toBe('TENANT_ADMIN');
      }
      expect(providers.outbox).toHaveLength(before);
    });
  });

  describe('list', () => {
    it('answers the providers of the organization that are not deleted, oldest first, with who manages each', async () => {
      await fromEnvironment();
      const own = await created();
      const gone = await created({ slug: 'old-sso', issuer: 'https://old.example.com' });
      expectOk(await administration.delete({ actor: admin, providerId: gone }));
      const rows = expectOk(await administration.list({ actor: admin }));
      expect(rows.map((row) => [row.slug, row.managedBy, row.enabled])).toEqual([['dev-idp', 'ENVIRONMENT', true], ['acme-sso', 'TENANT', true]]);
      expect(rows[1]).toEqual({
        id: own, slug: 'acme-sso', kind: 'BRIDGE', displayName: 'Acme staff', managedBy: 'TENANT', enabled: true,
        issuer: 'https://login.acme.example.com', jwksUri: 'https://login.acme.example.com/jwks', ssoUrl: 'https://login.acme.example.com/sso', createdAt: ctx.now,
        accountManagementUrl: null,
      });
    });
  });

  describe('create', () => {
    it('creates an enabled BRIDGE provider of the organization, audited by the admin', async () => {
      const id = await created();
      expect(await stateOf(id)).toMatchObject({ slug: 'acme-sso', managedBy: 'TENANT', enabled: true });
      expect(providers.outbox.map((event) => [event.type, event.actor])).toEqual([['identity.identity-provider-created', { type: 'AGENT', id: ADMIN_ID }]]);
    });

    it.each<[string, Partial<CreateIdentityProviderCommand>, new (...args: never[]) => Error]>([
      ['data that breaks the rules', { jwksUri: 'https://127.0.0.1/jwks' }, InvalidIdentityProviderDataError],
      ['the slug of a provider that exists', { issuer: 'https://other.example.com' }, IdentityProviderSlugTakenError],
      ['the issuer of a provider that exists', { slug: 'other' }, IdentityProviderIssuerTakenError],
    ])('refuses %s', async (_, overrides, error) => {
      await created();
      expect(await administration.create(bridge(overrides)).then((result) => result.unwrapErr())).toBeInstanceOf(error);
    });

    it('refuses the slug of an environment provider, and of a deleted one for ever', async () => {
      await fromEnvironment('dev-idp');
      expectErr(await administration.create(bridge({ slug: 'dev-idp' })), IdentityProviderSlugTakenError);
      const gone = await created();
      expectOk(await administration.delete({ actor: admin, providerId: gone }));
      expectErr(await administration.create(bridge({ issuer: 'https://new.example.com' })), IdentityProviderSlugTakenError);
      expectOk(await administration.create(bridge({ slug: 'acme-new' }))); // the issuer of the deleted one is free again
    });

    // F29: a kind the API does not know is refused, never created as a BRIDGE (the OIDC kinds have their own suite: oidc-identity-provider-administration.spec.ts).
    it.each(['SAML', 'oidc', ''])('refuses the kind %j with INVALID_IDENTITY_PROVIDER_DATA (kind), creating nothing', async (kind) => {
      const error = expectErr(await administration.create(bridge({ kind: kind as CreateIdentityProviderCommand['kind'] })), InvalidIdentityProviderDataError);
      expect(error.field).toBe('kind');
      expect(await providers.list()).toEqual([]);
    });

    it(`keeps at most ${MAX_PROVIDERS_PER_TENANT} providers that are not deleted`, async () => {
      for (let n = 0; n < MAX_PROVIDERS_PER_TENANT; n += 1) await created({ slug: `sso-${n}`, issuer: `https://sso-${n}.example.com` });
      expect(expectErr(await administration.create(bridge({ slug: 'one-more', issuer: 'https://one-more.example.com' })), IdentityProviderLimitReachedError).limit).toBe(MAX_PROVIDERS_PER_TENANT);
    });
  });

  describe('update', () => {
    const edit = (providerId: string, overrides: Record<string, string> = {}) =>
      administration.update({ actor: admin, providerId, displayName: 'Acme', issuer: 'https://login.acme.example.com', jwksUri: 'https://keys.acme.example.com/jwks', ssoUrl: 'https://login.acme.example.com/sso', ...overrides });

    it('replaces the editable settings, audited with the fields that changed; any spelling of the id finds it', async () => {
      const id = await created();
      expectOk(await edit(id.toUpperCase()));
      expect(await stateOf(id)).toMatchObject({ displayName: 'Acme', settings: { jwksUri: 'https://keys.acme.example.com/jwks' } });
      expect(providers.outbox.at(-1)?.payload).toEqual({ providerId: id, slug: 'acme-sso', fields: ['displayName', 'jwksUri'] });
    });

    // ADR-0102 §4.3, §7.1 (SetProviderAccountManagementUrl): with the edit of the provider, recorded as one of its fields; left out, kept; null, cleared.
    it('sets the account management link with the edit, keeps it when left out and clears it with null', async () => {
      const id = await created();
      expectOk(await administration.update({ actor: admin, providerId: id, displayName: 'Acme', issuer: 'https://login.acme.example.com', jwksUri: 'https://login.acme.example.com/jwks', ssoUrl: 'https://login.acme.example.com/sso', accountManagementUrl: 'https://account.acme.example.com/' }));
      expect(providers.outbox.at(-1)?.payload).toEqual({ providerId: id, slug: 'acme-sso', fields: ['displayName', 'accountManagementUrl'] });
      expectOk(await edit(id));
      expect(expectOk(await administration.list({ actor: admin })).find((row) => row.id === id)?.accountManagementUrl).toBe('https://account.acme.example.com/');
      expectOk(await administration.update({ actor: admin, providerId: id, displayName: 'Acme', issuer: 'https://login.acme.example.com', jwksUri: 'https://keys.acme.example.com/jwks', ssoUrl: 'https://login.acme.example.com/sso', accountManagementUrl: null }));
      expect(expectOk(await administration.list({ actor: admin })).find((row) => row.id === id)?.accountManagementUrl).toBeNull();
    });

    it.each([
      ['an unknown id', UNKNOWN],
      ['a value that is not an id (never repeated in the error)', 'not-an-id'],
    ])('answers not found for %s', async (_, providerId) => {
      expect(expectErr(await edit(providerId), IdentityProviderNotFoundError).message).not.toContain('not-an-id');
    });

    it('answers not found for a deleted provider, and refuses a provider of the environment', async () => {
      const gone = await created();
      expectOk(await administration.delete({ actor: admin, providerId: gone }));
      expectErr(await edit(gone), IdentityProviderNotFoundError);
      expectErr(await edit(await fromEnvironment()), IdentityProviderManagedByEnvironmentError);
    });

    it('refuses invalid settings, and any change of the issuer (immutable: another issuer is another provider)', async () => {
      const id = await created();
      expectErr(await edit(id, { ssoUrl: 'http://login.acme.example.com/sso' }), InvalidIdentityProviderDataError);
      expectErr(await edit(id, { issuer: 'https://second.example.com' }), IdentityProviderIssuerImmutableError);
      expect(await stateOf(id)).toMatchObject({ settings: { issuer: 'https://login.acme.example.com' }, displayName: 'Acme staff' });
    });
  });

  describe('disable, enable and delete', () => {
    it('disables and enables an organization provider, idempotent and audited once', async () => {
      const id = await created();
      expectOk(await administration.setEnabled({ actor: admin, providerId: id, enabled: false }));
      expectOk(await administration.setEnabled({ actor: admin, providerId: id, enabled: false }));
      expectOk(await administration.setEnabled({ actor: admin, providerId: id, enabled: true }));
      expect(providers.outbox.map((event) => event.type).slice(1)).toEqual(['identity.identity-provider-disabled', 'identity.identity-provider-enabled']);
    });

    it('refuses a provider of the environment (read-only through the API) and a deleted one', async () => {
      const env = await fromEnvironment();
      expectErr(await administration.setEnabled({ actor: admin, providerId: env, enabled: false }), IdentityProviderManagedByEnvironmentError);
      expectErr(await administration.delete({ actor: admin, providerId: env }), IdentityProviderManagedByEnvironmentError);
      const gone = await created();
      expectOk(await administration.delete({ actor: admin, providerId: gone }));
      expectErr(await administration.setEnabled({ actor: admin, providerId: gone, enabled: true }), IdentityProviderNotFoundError);
      expectErr(await administration.delete({ actor: admin, providerId: gone }), IdentityProviderNotFoundError);
    });

    // ADR-0046 §12: disabling (or deleting) revokes the sessions opened through the provider, each with its own event.
    it.each([
      ['disabling', (id: string) => administration.setEnabled({ actor: admin, providerId: id, enabled: false })],
      ['deleting', (id: string) => administration.delete({ actor: admin, providerId: id })],
    ])('revokes the sessions opened through the provider when %s it, and no other', async (_, retire) => {
      const id = await created();
      await created({ slug: 'second', issuer: 'https://second.example.com' });
      const agentId = await anAdminThrough(['acme-sso', 'second']);
      const [through, other] = [await sessionThrough('acme-sso', agentId), await sessionThrough('second', agentId)];
      expectOk(await retire(id));
      const byId = new Map(sessions.snapshots().map((s) => [s.id, s]));
      expect(byId.get(through.id)).toMatchObject({ revokedReason: 'PROVIDER_DISABLED' });
      expect(byId.get(other.id)).toMatchObject({ revokedAt: null });
      expect(sessions.outbox.filter((event) => event.type === 'identity.agent-session-revoked').map((event) => event.payload['reason'])).toEqual(['PROVIDER_DISABLED']);
    });

    // ADR-0046 §11: nobody can lock the organization out of its own administration.
    describe('the lockout guard', () => {
      it.each([
        ['disable', (id: string) => administration.setEnabled({ actor: admin, providerId: id, enabled: false })],
        ['delete', (id: string) => administration.delete({ actor: admin, providerId: id })],
      ])('refuses to %s the last enabled provider through which an active tenant admin can sign in, and changes nothing', async (_, retire) => {
        const id = await created();
        await anAdminThrough(['acme-sso']);
        await anAdminThrough(['second'], { active: false }); // a deactivated admin signs in through nothing
        await anAdminThrough(['second'], { tenantAdmin: false }); // an agent that is no admin does not count
        const before = providers.outbox.length;
        expectErr(await retire(id), LastAdminSignInProviderError);
        expect((await stateOf(id)).enabled).toBe(true);
        expect(providers.outbox).toHaveLength(before);
      });

      it('lets it go when an active admin can still sign in through another enabled provider, the environment\'s included', async () => {
        const id = await created();
        await fromEnvironment('dev-idp');
        await anAdminThrough(['acme-sso']);
        await anAdminThrough(['dev-idp']);
        expectOk(await administration.setEnabled({ actor: admin, providerId: id, enabled: false }));
      });

      it('counts only enabled providers as a way in: the second provider of the admin being disabled does not save the first', async () => {
        const id = await created();
        const second = await created({ slug: 'second', issuer: 'https://second.example.com' });
        await anAdminThrough(['acme-sso', 'second']);
        expectOk(await administration.setEnabled({ actor: admin, providerId: second, enabled: false }));
        expectErr(await administration.setEnabled({ actor: admin, providerId: id, enabled: false }), LastAdminSignInProviderError);
      });

      it('never blocks a provider no active admin signs in through, nor one that is already disabled', async () => {
        const id = await created();
        const unused = await created({ slug: 'unused', issuer: 'https://unused.example.com' });
        await anAdminThrough(['acme-sso']);
        expectOk(await administration.setEnabled({ actor: admin, providerId: unused, enabled: false }));
        expectOk(await administration.delete({ actor: admin, providerId: unused }));
        expect((await stateOf(id)).enabled).toBe(true);
      });
    });
  });
});
