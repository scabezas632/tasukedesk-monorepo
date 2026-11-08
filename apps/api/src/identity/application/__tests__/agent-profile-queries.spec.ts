import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentAvatarStore } from '../../../../test/fakes/fake-agent-avatar-ports.js';
import { InMemoryAgentIdentityProviderRepository } from '../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryAgentSessionRepository } from '../../../../test/in-memory/in-memory-agent-session.repository.js';
import { InMemoryAgentSignIns } from '../../../../test/in-memory/in-memory-agent-sign-ins.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { Agent } from '../../domain/agent.js';
import type { LinkedIdentity } from '../../domain/agent.js';
import { AgentIdentityProvider } from '../../domain/agent-identity-provider.js';
import type { CreateOidcProviderInput } from '../../domain/agent-identity-provider.js';
import { DEFAULT_AGENT_PREFERENCES } from '../../domain/agent-preferences.js';
import { AgentAvatarNotFoundError, CurrentSessionUnknownError, SelfOnlyOperationError } from '../../domain/agent-profile.errors.js';
import { GOOGLE_ISSUER, NO_JIT } from '../../domain/oidc-settings.js';
import { AgentProfilePolicy } from '../agent-profile.policy.js';
import { GetAgentAvatar } from '../get-agent-avatar.js';
import { GetOwnProfile } from '../get-own-profile.js';
import { newAvatarKeyOf } from '../ports/agent-avatars.js';
import { UnlinkOwnIdentity } from '../unlink-own-identity.js';
import { UpdateOwnPreferences } from '../update-own-preferences.js';

const ISSUER = 'https://login.acme.example.com';
const oidc = (overrides: Partial<CreateOidcProviderInput> = {}): CreateOidcProviderInput => ({
  kind: 'OIDC', slug: 'acme-sso', displayName: 'Acme SSO', issuer: ISSUER, clientId: 'tasuke', credentials: { method: 'client_secret_basic', secret: 's' as SealedSecret },
  redirectUris: ['https://acme.desk.example.com/cb'], allowedDomains: [], jit: NO_JIT,
  endpoints: { authorizationEndpoint: `${ISSUER}/a`, tokenEndpoint: `${ISSUER}/t`, jwksUri: `${ISSUER}/k` }, ...overrides,
});

describe('agent profile queries and session-bound commands (ADR-0102 §4, §8)', () => {
  let agents: InMemoryAgentRepository;
  let providers: InMemoryAgentIdentityProviderRepository;
  let avatars: InMemoryAgentAvatarStore;
  let contexts: DefaultDomainContextFactory;
  let signIns: InMemoryAgentSignIns;
  let logger: FakeAppLogger;

  beforeEach(() => {
    agents = new InMemoryAgentRepository();
    signIns = new InMemoryAgentSignIns();
    logger = new FakeAppLogger();
    providers = new InMemoryAgentIdentityProviderRepository();
    avatars = new InMemoryAgentAvatarStore();
    contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  });

  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const actorOf = (agent: Agent, tenantId = TEST_TENANT_ID): ActorRef => ({ type: 'AGENT', tenantId, agentId: agent.id, tenantAdmin: false, memberships: [], teamIds: [] });
  const anAgent = async (identities: LinkedIdentity[] = []): Promise<Agent> => {
    const agent = expectOk(Agent.register({ displayName: 'Ada', email: 'ada@example.test' }, system()));
    for (const identity of identities) expectOk(agent.linkIdentity(identity, system()));
    expectOk(await agents.save(agent));
    agents.outbox.length = 0;
    return (await agents.findById(agent.id)).unwrap();
  };
  const profile = () => new GetOwnProfile(agents, new AgentProfilePolicy(), providers, signIns, logger);

  describe('GetOwnProfile', () => {
    it('answers the agent its own profile: name and its source, e-mail, avatar, preferences and identities without subjects', async () => {
      expectOk(await providers.save(expectOk(AgentIdentityProvider.createOidc(oidc(), system()))));
      expectOk(await providers.save(expectOk(AgentIdentityProvider.createOidc(oidc({ kind: 'GOOGLE', slug: 'google', displayName: 'Google', issuer: GOOGLE_ISSUER }), system()))));
      const ada = await anAgent([{ provider: 'google', subject: 'g-1' }, { provider: 'acme-sso', subject: 's-1' }, { provider: 'gone', subject: 'x' }]);
      const answer = expectOk(await profile().execute({ actor: actorOf(ada), currentSession: { provider: 'acme-sso', subject: 's-1' } }));
      expect(answer).toEqual({
        id: ada.id, displayName: 'Ada', displayNameProvider: 'acme-sso', email: 'ada@example.test', avatar: null, preferences: DEFAULT_AGENT_PREFERENCES,
        identities: [
          { provider: 'google', providerDisplayName: 'Google', kind: 'GOOGLE', accountManagementUrl: 'https://myaccount.google.com', current: false, lastSignInAt: null },
          { provider: 'acme-sso', providerDisplayName: 'Acme SSO', kind: 'OIDC', accountManagementUrl: null, current: true, lastSignInAt: null },
          { provider: 'gone', providerDisplayName: null, kind: null, accountManagementUrl: null, current: false, lastSignInAt: null },
        ],
      });
      expect(JSON.stringify(answer)).not.toMatch(/g-1|s-1/);
    });

    // ADR-0102 §4.2: the instant each identity last opened a session, by provider AND subject; none recorded (before this was kept, or never signed in) is null.
    it('answers when each identity last signed in, telling two accounts at one provider apart, and null for one without a record', async () => {
      expectOk(await providers.save(expectOk(AgentIdentityProvider.createOidc(oidc(), system()))));
      const ada = await anAgent([{ provider: 'acme-sso', subject: 's-1' }, { provider: 'acme-sso', subject: 's-2' }, { provider: 'gone', subject: 'x' }]);
      const grace = await anAgent([{ provider: 'gone', subject: 'y' }]);
      const [first, second] = [new Date('2026-11-01T08:30:00.000Z'), new Date('2026-11-06T17:05:00.000Z')];
      await signIns.record(ada.id, { provider: 'acme-sso', subject: 's-2' }, second);
      await signIns.record(ada.id, { provider: 'acme-sso', subject: 's-1' }, first);
      await signIns.record(grace.id, { provider: 'gone', subject: 'y' }, second);
      const answer = expectOk(await profile().execute({ actor: actorOf(ada), currentSession: null }));
      expect(answer.identities.map((identity) => [identity.provider, identity.lastSignInAt])).toEqual([['acme-sso', first], ['acme-sso', second], ['gone', null]]);
    });

    // ADR-0102 §4.2: the instants are read for the identities the agent holds now, matched by provider AND subject, so a row left behind for one it no longer holds
    // never surfaces, not even on another account it holds at the same provider.
    it('never reports the sign-in of an identity the agent no longer holds', async () => {
      expectOk(await providers.save(expectOk(AgentIdentityProvider.createOidc(oidc(), system()))));
      const ada = await anAgent([{ provider: 'acme-sso', subject: 's-1' }]);
      await signIns.record(ada.id, { provider: 'acme-sso', subject: 's-unlinked' }, new Date('2026-11-06T17:05:00.000Z'));
      await signIns.record(ada.id, { provider: 'gone', subject: 'x' }, new Date('2026-11-06T17:05:00.000Z'));
      const answer = expectOk(await profile().execute({ actor: actorOf(ada), currentSession: null }));
      expect(answer.identities.map((identity) => [identity.provider, identity.lastSignInAt])).toEqual([['acme-sso', null]]);
    });

    // ADR-0102 §4.2: the instants are a detail of the page; a store of sign-ins that does not answer never takes the profile down with it.
    it('answers the profile without any last sign-in when the sign-ins cannot be read, and says so with the agent id only', async () => {
      expectOk(await providers.save(expectOk(AgentIdentityProvider.createOidc(oidc(), system()))));
      const ada = await anAgent([{ provider: 'acme-sso', subject: 's-1' }, { provider: 'gone', subject: 'x' }]);
      await signIns.record(ada.id, { provider: 'acme-sso', subject: 's-1' }, new Date('2026-11-06T17:05:00.000Z'));
      signIns.failReads = true;
      const answer = expectOk(await profile().execute({ actor: actorOf(ada), currentSession: { provider: 'acme-sso', subject: 's-1' } }));
      expect(answer).toMatchObject({ id: ada.id, displayName: 'Ada', displayNameProvider: 'acme-sso', email: 'ada@example.test' });
      expect(answer.identities).toEqual([
        { provider: 'acme-sso', providerDisplayName: 'Acme SSO', kind: 'OIDC', accountManagementUrl: null, current: true },
        { provider: 'gone', providerDisplayName: null, kind: null, accountManagementUrl: null, current: false },
      ]);
      expect(answer.identities.some((identity) => 'lastSignInAt' in identity)).toBe(false); // unknown, not «none recorded» (null)
      expect(logger.warnings).toEqual([{ event: 'agent_sign_ins_not_read', fields: { agentId: ada.id } }]);
      expect(JSON.stringify(logger.lines())).not.toMatch(/s-1|ada@example|Ada/);
    });

    it('says nobody syncs the name when no trusted provider holds an identity, and marks no identity current without a session', async () => {
      expectOk(await providers.save(expectOk(AgentIdentityProvider.createOidc(oidc({ kind: 'GOOGLE', slug: 'google', displayName: 'Google', issuer: GOOGLE_ISSUER }), system()))));
      const ada = await anAgent([{ provider: 'google', subject: 'g-1' }]);
      const answer = expectOk(await profile().execute({ actor: actorOf(ada), currentSession: null }));
      expect(answer.displayNameProvider).toBeNull();
      expect(answer.identities.map((identity) => identity.current)).toEqual([false]);
    });

    it.each([
      ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'c', productId: 'p', companyScope: false } as const],
      ['a service', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: 'p', apiKeyId: 'k', scopes: [] } as const],
    ])('refuses %s', async (_, actor) => {
      expectErr(await profile().execute({ actor, currentSession: null }), SelfOnlyOperationError);
    });
  });

  describe('GetAgentAvatar', () => {
    const avatarOf = () => new GetAgentAvatar(agents, avatars);
    const withAvatar = async (): Promise<{ agent: Agent; version: number }> => {
      const ada = await anAgent();
      const avatar = expectOk(ada.changeAvatar({ kind: 'UPLOAD' }, system()));
      expectOk(await agents.save(ada));
      await avatars.put(newAvatarKeyOf(TEST_TENANT_ID, ada.id, avatar), { webp256: Uint8Array.of(2, 5, 6), webp64: Uint8Array.of(6, 4) });
      return { agent: ada, version: avatar.version };
    };

    it('serves each size of the current version, by the key the agent names (storage id included), to any agent of the organization', async () => {
      const { agent, version } = await withAvatar();
      const grace = await anAgent();
      expect([...expectOk(await avatarOf().execute({ actor: actorOf(grace), agentId: agent.id.toUpperCase(), size: 64, version }))]).toEqual([6, 4]);
      expect([...expectOk(await avatarOf().execute({ actor: actorOf(grace), agentId: agent.id, size: 256, version }))]).toEqual([2, 5, 6]);
    });

    it('answers not found for another version than the current one', async () => {
      const { agent, version } = await withAvatar();
      expectErr(await avatarOf().execute({ actor: actorOf(agent), agentId: agent.id, size: 64, version: version + 1 }), AgentAvatarNotFoundError);
    });

    it('answers not found to an agent of another organization (the request runs in its own tenant)', async () => {
      const { agent, version } = await withAvatar();
      const outsider = { ...actorOf(agent), tenantId: OTHER_TENANT_ID };
      expectErr(await inTenant(OTHER_TENANT_ID, () => avatarOf().execute({ actor: outsider, agentId: agent.id, size: 64, version })), AgentAvatarNotFoundError);
    });

    it('answers not found for an agent without an avatar, a value that is not an id, and a customer', async () => {
      const ada = await anAgent();
      expectErr(await avatarOf().execute({ actor: actorOf(ada), agentId: ada.id, size: 64, version: 1 }), AgentAvatarNotFoundError);
      expectErr(await avatarOf().execute({ actor: actorOf(ada), agentId: 'not-an-id', size: 64, version: 1 }), AgentAvatarNotFoundError);
      expectErr(await avatarOf().execute({ actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'c', productId: 'p', companyScope: false }, agentId: ada.id, size: 64, version: 1 }), AgentAvatarNotFoundError);
    });
  });

  describe('UnlinkOwnIdentity without a known session', () => {
    it('fails closed: no identity is unlinked while the session of the request is unknown', async () => {
      expectOk(await providers.save(expectOk(AgentIdentityProvider.createOidc(oidc(), system()))));
      expectOk(await providers.save(expectOk(AgentIdentityProvider.createOidc(oidc({ slug: 'other-sso', issuer: 'https://other.example.com' }), system()))));
      const ada = await anAgent([{ provider: 'acme-sso', subject: 's-1' }, { provider: 'other-sso', subject: 'o-1' }]);
      const unlink = new UnlinkOwnIdentity(agents, new AgentProfilePolicy(), new InMemoryUnitOfWork(), contexts, new InMemoryAgentSessionRepository(), providers, signIns);
      expectErr(await unlink.execute({ actor: actorOf(ada), agentId: ada.id, provider: 'other-sso', currentSession: null }), CurrentSessionUnknownError);
      expect((await agents.findById(ada.id)).unwrap().toSnapshot().identities).toHaveLength(2);
      expect(agents.outbox).toEqual([]);
    });
  });

  describe('UpdateOwnPreferences', () => {
    it('answers the keys that changed and the merged preferences', async () => {
      const ada = await anAgent();
      const update = new UpdateOwnPreferences(agents, new AgentProfilePolicy(), new InMemoryUnitOfWork(), contexts);
      const done = expectOk(await update.execute({ actor: actorOf(ada), agentId: ada.id, preferences: { theme: 'dark', inboxDensity: 'comfortable' } }));
      expect(done).toEqual({ changed: ['theme'], preferences: { ...DEFAULT_AGENT_PREFERENCES, theme: 'dark' } });
      expect(expectOk(await update.execute({ actor: actorOf(ada), agentId: ada.id, preferences: { theme: 'dark' } }))).toEqual({ changed: [], preferences: { ...DEFAULT_AGENT_PREFERENCES, theme: 'dark' } });
    });
  });
});
