import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAvatarImageNormalizer, FakeProviderPictureFetcher, InMemoryAgentAvatarCleanups, InMemoryAgentAvatarStore } from '../../../../test/fakes/fake-agent-avatar-ports.js';
import { InMemoryAgentSignIns } from '../../../../test/in-memory/in-memory-agent-sign-ins.js';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentIdentityProviderRepository } from '../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryAgentSessionRepository } from '../../../../test/in-memory/in-memory-agent-session.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { UnitOfWork } from '../../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { Agent } from '../../domain/agent.js';
import type { LinkedIdentity } from '../../domain/agent.js';
import { AVATAR_MAX_SOURCE_BYTES, AVATAR_MAX_UPLOAD_BYTES } from '../../domain/agent-avatar.js';
import { AgentIdentityProvider } from '../../domain/agent-identity-provider.js';
import type { CreateOidcProviderInput } from '../../domain/agent-identity-provider.js';
import { GOOGLE_ISSUER } from '../../domain/oidc-settings.js';
import { AgentSession } from '../../domain/agent-session.js';
import { DEFAULT_AGENT_PREFERENCES } from '../../domain/agent-preferences.js';
import {
  AvatarTooLargeError,
  CurrentSessionIdentityCannotBeUnlinkedError,
  DisplayNameManagedByProviderError,
  InvalidAgentPreferencesError,
  InvalidAvatarImageError,
  LastIdentityCannotBeUnlinkedError,
  ProviderPictureUnavailableError,
  SelfOnlyOperationError,
  UnsupportedAvatarTypeError,
} from '../../domain/agent-profile.errors.js';
import { PersonalAccessTokenNotAllowedError } from '../../domain/personal-access-token.errors.js';
import { IdentityAlreadyLinkedError, InsufficientRoleError, InvalidAgentDataError } from '../../domain/identity.errors.js';
import { AgentProfilePolicy } from '../agent-profile.policy.js';
import { AgentAvatarBytes, ORPHAN_AVATAR_GRACE_MS, SWEEP_ORPHAN_AVATARS_TASK } from '../agent-avatar-bytes.js';
import { ChangeOwnAvatar } from '../change-own-avatar.js';
import { avatarKeyOf } from '../ports/agent-avatars.js';
import { EraseDeactivatedAgentProfile } from '../erase-deactivated-agent-profile.js';
import { AgentAdministrationPolicy } from '../agent-administration.policy.js';
import { ReactivateAgent } from '../reactivate-agent.js';
import { SweepOrphanAgentAvatars } from '../sweep-orphan-agent-avatars.js';
import { LinkOwnIdentity } from '../link-own-identity.js';
import { RemoveAgentAvatar, RemoveOwnAvatar } from '../remove-avatar.js';
import { RenameAgent } from '../rename-agent.js';
import { UnlinkOwnIdentity } from '../unlink-own-identity.js';
import { UpdateOwnPreferences } from '../update-own-preferences.js';

const ISSUER = 'https://login.acme.example.com';
const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7);
const GIF = Uint8Array.of(0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 7);
const PICTURE = 'https://pictures.acme.example.com/ada.jpg';

describe('AgentProfilePolicy', () => {
  const policy = new AgentProfilePolicy();
  const agent = (agentId: string, tenantAdmin = false): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin, memberships: [], teamIds: [] });
  const ID = '00000000-0000-7000-8000-00000000abcd';
  const contact: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'c', productId: 'p', companyScope: false };
  const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: 'p', apiKeyId: 'k', scopes: [] };
  const systemActor: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'x' };

  it.each([
    ['the agent itself', agent(ID), 'allowed'],
    ['the agent itself, another spelling of its id', agent(ID.toUpperCase()), 'allowed'],
    ['another agent', agent('00000000-0000-7000-8000-0000000000ff'), 'SelfOnlyOperationError'],
    ['a tenant admin on another agent', agent('00000000-0000-7000-8000-0000000000ff', true), 'SelfOnlyOperationError'],
    ['a customer', contact, 'SelfOnlyOperationError'],
    ['a service', service, 'SelfOnlyOperationError'],
  ])('own profile of an agent, by %s → %s', (_, actor, expected) => {
    const result = policy.ownProfile(actor, ID);
    if (expected === 'allowed') expectOk(result);
    else expectErr(result, SelfOnlyOperationError);
  });

  it.each([
    ['a tenant admin', agent(ID, true), 'allowed'],
    ['an agent', agent(ID), 'InsufficientRoleError'],
    ['a system actor', systemActor, 'InsufficientRoleError'],
  ])('administration of a profile by %s → %s', (_, actor, expected) => {
    const result = policy.administerProfile(actor);
    if (expected === 'allowed') expectOk(result);
    else expectErr(result, InsufficientRoleError);
  });
});

describe('agent profile use cases (ADR-0102)', () => {
  let agents: InMemoryAgentRepository;
  let sessions: InMemoryAgentSessionRepository;
  let providers: InMemoryAgentIdentityProviderRepository;
  let avatars: InMemoryAgentAvatarStore;
  let normalizer: FakeAvatarImageNormalizer;
  let pictures: FakeProviderPictureFetcher;
  let logger: FakeAppLogger;
  let contexts: DefaultDomainContextFactory;
  let clock: FakeClock;
  let cleanups: InMemoryAgentAvatarCleanups;
  let signIns: InMemoryAgentSignIns;
  let scheduler: InMemoryScheduler;

  beforeEach(() => {
    agents = new InMemoryAgentRepository();
    sessions = new InMemoryAgentSessionRepository();
    providers = new InMemoryAgentIdentityProviderRepository();
    avatars = new InMemoryAgentAvatarStore();
    normalizer = new FakeAvatarImageNormalizer();
    pictures = new FakeProviderPictureFetcher();
    logger = new FakeAppLogger();
    clock = new FakeClock();
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    cleanups = new InMemoryAgentAvatarCleanups();
    signIns = new InMemoryAgentSignIns();
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
  });

  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const deps = [() => agents, () => new AgentProfilePolicy(), () => new InMemoryUnitOfWork(), () => contexts] as const;
  const base = () => [deps[0](), deps[1](), deps[2](), deps[3]()] as const;
  const bytes = () => new AgentAvatarBytes(avatars, cleanups, scheduler, clock, logger);
  const changeAvatar = (unitOfWork: UnitOfWork = new InMemoryUnitOfWork()) =>
    new ChangeOwnAvatar(agents, new AgentProfilePolicy(), unitOfWork, contexts, avatars, normalizer, pictures, providers, bytes());
  const removeOwn = () => new RemoveOwnAvatar(...base(), bytes());
  const removeOther = () => new RemoveAgentAvatar(...base(), bytes());
  const erase = () => new EraseDeactivatedAgentProfile(agents, new InMemoryUnitOfWork(), contexts, bytes());
  const sweep = () => new SweepOrphanAgentAvatars({ agents, cleanups, store: avatars, clock, logger });
  const preferences = () => new UpdateOwnPreferences(...base());
  const rename = () => new RenameAgent(...base(), providers);
  const unlink = () => new UnlinkOwnIdentity(...base(), sessions, providers, signIns);
  const link = () => new LinkOwnIdentity(...base(), providers);

  const actorOf = (agent: Agent, tenantAdmin = false): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: agent.id, tenantAdmin, memberships: [], teamIds: [] });
  const anAgent = async (identities: LinkedIdentity[] = [], options: { tenantAdmin?: boolean } = {}): Promise<Agent> => {
    const agent = expectOk(Agent.register({ displayName: 'Ada', email: 'ada@example.test', tenantAdmin: options.tenantAdmin ?? false }, system()));
    for (const identity of identities) expectOk(agent.linkIdentity(identity, system()));
    expectOk(await agents.save(agent));
    agents.outbox.length = 0;
    return agent;
  };
  const stored = async (agent: Agent) => (await agents.findById(agent.id)).unwrap().toSnapshot();
  const aProvider = async (overrides: Partial<CreateOidcProviderInput> = {}): Promise<AgentIdentityProvider> => {
    const provider = expectOk(AgentIdentityProvider.createOidc({
      kind: 'OIDC', slug: 'acme-sso', displayName: 'Acme', issuer: ISSUER, clientId: 'tasuke', credentials: { method: 'client_secret_basic', secret: 's' as SealedSecret },
      redirectUris: ['https://acme.desk.example.com/cb'], allowedDomains: [], jit: { enabled: false, allowedDomains: [] },
      endpoints: { authorizationEndpoint: `${ISSUER}/a`, tokenEndpoint: `${ISSUER}/t`, jwksUri: `${ISSUER}/k` }, ...overrides,
    }, system()));
    expectOk(await providers.save(provider));
    return provider;
  };
  /** Disables a stored provider (reloaded first: a saved instance keeps its old version). */
  const disable = async (slug: string): Promise<void> => {
    const provider = (await providers.findBySlug(slug)).unwrap();
    expectOk(provider.disable(system()));
    expectOk(await providers.save(provider));
  };
  const googlePersonal = () => aProvider({ kind: 'GOOGLE', slug: 'google', issuer: GOOGLE_ISSUER });
  const aBridge = async (slug = 'acme-bridge'): Promise<AgentIdentityProvider> => {
    const bridge = expectOk(AgentIdentityProvider.create({ slug, displayName: 'Bridge', issuer: 'https://bridge.acme.example.com', jwksUri: 'https://bridge.acme.example.com/jwks', ssoUrl: 'https://bridge.acme.example.com/sso' }, system()));
    expectOk(await providers.save(bridge));
    return bridge;
  };

  describe('ChangeOwnAvatar', () => {
    it('stores the normalized upload under a new version and records it', async () => {
      const ada = await anAgent();
      const done = expectOk(await changeAvatar().execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'UPLOAD', bytes: PNG } }));
      // The version is the one of the save that records it (the agent was saved once already): never reused, as the served URL carries it.
      expect(done).toEqual({ avatarVersion: 2 });
      expect((await stored(ada)).avatar).toEqual({ version: 2, storageId: expect.any(String) });
      expect(avatars.keys()).toEqual([`${TEST_TENANT_ID}/${ada.id}/2`]);
      expect(agents.outbox.map((e) => [e.type, e.payload])).toEqual([['identity.agent-avatar-changed', { agentId: ada.id, avatarVersion: 2, source: 'UPLOAD' }]]);
    });

    it('deletes the bytes of the version it replaces', async () => {
      const ada = await anAgent();
      expectOk(await changeAvatar().execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'UPLOAD', bytes: PNG } }));
      const second = expectOk(await changeAvatar().execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'UPLOAD', bytes: PNG } }));
      expect(avatars.keys()).toEqual([`${TEST_TENANT_ID}/${ada.id}/${second.avatarVersion}`]);
    });

    it('keeps the new avatar when the old bytes cannot be deleted, leaving them to the orphan sweep and logging ids only', async () => {
      const ada = await anAgent();
      expectOk(await changeAvatar().execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'UPLOAD', bytes: PNG } }));
      avatars.failDeletes = true;
      expectOk(await changeAvatar().execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'UPLOAD', bytes: PNG } }));
      expect((await stored(ada)).avatar).toEqual({ version: 3, storageId: expect.any(String) });
      // R4: the class of the fault, never its message (which may echo a key or a host).
      expect(logger.warnings).toEqual([{ event: 'agent_avatar_delete_failed', fields: { agentId: ada.id, avatarVersion: 2, cause: 'Error' } }]);
      expect(cleanups.keys()).toEqual([`${TEST_TENANT_ID}/${ada.id}/2`]);
      expect(scheduler.pending().map((task) => [task.type, task.dedupeKey])).toEqual([[SWEEP_ORPHAN_AVATARS_TASK, SWEEP_ORPHAN_AVATARS_TASK]]);
    });

    // No orphan, no dangling name: a save that fails writes no bytes; a put that fails leaves its key to the sweep, never a committed agent naming it.
    it('writes no bytes when the save of the agent fails (a stale version)', async () => {
      const ada = await anAgent();
      vi.spyOn(agents, 'save').mockResolvedValueOnce(Err(new ConcurrencyError('Agent', ada.id)));
      expect((await changeAvatar().execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'UPLOAD', bytes: PNG } })).isErr()).toBe(true);
      expect(avatars.keys()).toEqual([]);
      expect(cleanups.keys()).toEqual([]);
    });

    it('leaves the key of a put that failed to the sweep and lets the fault through', async () => {
      const ada = await anAgent();
      avatars.failPuts = true;
      await expect(changeAvatar().execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'UPLOAD', bytes: PNG } })).rejects.toThrow('avatar store unavailable');
      expect(cleanups.keys()).toEqual([`${TEST_TENANT_ID}/${ada.id}/2`]);
    });

    // No orphan after a retried unit of work: the driver re-runs the work after a transient error; the first attempt's key, if no longer the one committed, goes to the sweep.
    it('leaves the bytes of an attempt the unit of work re-ran under another version to the sweep, keeping the committed ones', async () => {
      const ada = await anAgent();
      const retrying: UnitOfWork = {
        run: async (work) => {
          const first = await work();
          expect(first.isOk()).toBe(true);
          const other = (await agents.findById(ada.id)).unwrap(); // a concurrent change committed meanwhile: the re-run sees a newer agent
          expectOk(other.updatePreferences({ theme: 'dark' }, system()));
          expectOk(await agents.save(other));
          return work();
        },
        afterCommit: (callback) => callback(),
      };
      const done = expectOk(await changeAvatar(retrying).execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'UPLOAD', bytes: PNG } }));
      expect((await stored(ada)).avatar).toEqual({ version: done.avatarVersion, storageId: expect.any(String) });
      expect(cleanups.keys()).toEqual([`${TEST_TENANT_ID}/${ada.id}/2`]);
      expect(avatars.keys()).toContain(`${TEST_TENANT_ID}/${ada.id}/${done.avatarVersion}`);
    });

    it('logs ids and the fault class only when even the note for the sweep cannot be written', async () => {
      const ada = await anAgent();
      expectOk(await changeAvatar().execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'UPLOAD', bytes: PNG } }));
      [avatars.failDeletes, cleanups.failNotes] = [true, true];
      expectOk(await changeAvatar().execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'UPLOAD', bytes: PNG } }));
      expect(logger.errors).toEqual([{ event: 'agent_avatar_cleanup_not_noted', fields: { agentId: ada.id, avatarVersion: 2, cause: 'Error' } }]);
    });

    it('refuses to change the avatar of another agent, even for a tenant admin', async () => {
      const ada = await anAgent();
      const root = await anAgent([], { tenantAdmin: true });
      expectErr(await changeAvatar().execute({ actor: actorOf(root, true), agentId: ada.id, image: { kind: 'UPLOAD', bytes: PNG } }), SelfOnlyOperationError);
      expect(avatars.keys()).toEqual([]);
    });

    it.each([
      ['an upload over 1 MB', new Uint8Array(AVATAR_MAX_UPLOAD_BYTES + 1).fill(0x89), AvatarTooLargeError],
      ['a GIF', GIF, UnsupportedAvatarTypeError],
      ['an image the normalizer cannot decode', Uint8Array.of(0xff, 0xd8, 0xff, 0x00), InvalidAvatarImageError],
    ])('refuses %s and writes nothing', async (_, bytes, error) => {
      const ada = await anAgent();
      const result = await changeAvatar().execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'UPLOAD', bytes } });
      expect(result.isErr() && result.unwrapErr()).toBeInstanceOf(error);
      expect(avatars.keys()).toEqual([]);
      expect(agents.outbox).toEqual([]);
      expect((await stored(ada)).avatar).toBeNull();
    });

    it('takes the picture of a trusted provider once, bounded in size, and records the provider', async () => {
      await aProvider();
      const ada = await anAgent([{ provider: 'acme-sso', subject: 's' }]);
      pictures.pictures.set(PICTURE, PNG);
      expectOk(await changeAvatar().execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'PROVIDER', provider: 'acme-sso', pictureUrl: PICTURE } }));
      expect(pictures.requests).toEqual([{ url: PICTURE, maxBytes: AVATAR_MAX_SOURCE_BYTES }]);
      expect(agents.outbox.map((e) => e.payload)).toEqual([{ agentId: ada.id, avatarVersion: 2, source: 'PROVIDER', provider: 'acme-sso' }]);
    });

    it.each([
      ['a Google personal account (untrusted claims)', 'google', PICTURE, 'UNTRUSTED_PROVIDER'],
      ['a bridge (no picture claim)', 'acme-bridge', PICTURE, 'UNTRUSTED_PROVIDER'],
      ['a provider the agent holds no identity at', 'other-sso', PICTURE, 'NOT_LINKED'],
      ['no picture claim', 'acme-sso', null, 'NO_PICTURE'],
      ['a picture that is not https', 'acme-sso', 'http://pictures.acme.example.com/ada.jpg', 'NO_PICTURE'],
      ['a picture that cannot be downloaded', 'acme-sso', 'https://pictures.acme.example.com/missing.jpg', 'FETCH_FAILED'],
    ])('refuses the provider picture of %s', async (_, provider, pictureUrl, reason) => {
      await aProvider();
      await googlePersonal();
      await aBridge();
      await aProvider({ slug: 'other-sso', issuer: 'https://other.example.com' });
      const ada = await anAgent([{ provider: 'acme-sso', subject: 's' }, { provider: 'google', subject: 'g' }, { provider: 'acme-bridge', subject: 'b' }]);
      pictures.pictures.set(PICTURE, PNG);
      pictures.pictures.set('http://pictures.acme.example.com/ada.jpg', PNG);
      const error = expectErr(await changeAvatar().execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'PROVIDER', provider, pictureUrl } }), ProviderPictureUnavailableError);
      expect(error.reason).toBe(reason);
      expect(avatars.keys()).toEqual([]);
    });

    // Fails closed: a token issued before the `sid` claim names no session, so the provider (and its picture) of the sign-in is unknown until the next refresh.
    it('refuses the provider picture when the session of the request is unknown, naming the reason', async () => {
      await aProvider();
      const ada = await anAgent([{ provider: 'acme-sso', subject: 's' }]);
      const error = expectErr(await changeAvatar().execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'PROVIDER', provider: null, pictureUrl: null } }), ProviderPictureUnavailableError);
      expect(error.reason).toBe('SESSION_UNKNOWN');
      expect(error.problemField).toEqual({ field: 'picture', reason: 'SESSION_UNKNOWN' });
      expect(pictures.requests).toEqual([]);
    });

    it('refuses an empty upload as an image it cannot use', async () => {
      const ada = await anAgent();
      expectErr(await changeAvatar().execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'UPLOAD', bytes: new Uint8Array(0) } }), InvalidAvatarImageError);
    });

    it('refuses the picture of a disabled provider', async () => {
      await aProvider();
      await disable('acme-sso');
      const ada = await anAgent([{ provider: 'acme-sso', subject: 's' }]);
      pictures.pictures.set(PICTURE, PNG);
      expect(expectErr(await changeAvatar().execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'PROVIDER', provider: 'acme-sso', pictureUrl: PICTURE } }), ProviderPictureUnavailableError).reason).toBe('UNTRUSTED_PROVIDER');
    });
  });

  describe('RemoveOwnAvatar and RemoveAgentAvatar', () => {
    const withAvatar = async (): Promise<Agent> => {
      const ada = await anAgent();
      expectOk(await changeAvatar().execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'UPLOAD', bytes: PNG } }));
      agents.outbox.length = 0;
      return ada;
    };

    it('removes its own avatar and its bytes', async () => {
      const ada = await withAvatar();
      expect(expectOk(await removeOwn().execute({ actor: actorOf(ada), agentId: ada.id }))).toEqual({ removed: true });
      expect((await stored(ada)).avatar).toBeNull();
      expect(avatars.keys()).toEqual([]);
      expect(agents.outbox.map((e) => e.payload)).toEqual([{ agentId: ada.id, avatarVersion: 2 }]);
    });

    it('removing nothing answers removed false and records nothing', async () => {
      const ada = await anAgent();
      expect(expectOk(await removeOwn().execute({ actor: actorOf(ada), agentId: ada.id }))).toEqual({ removed: false });
      expect(agents.outbox).toEqual([]);
    });

    it('refuses to remove the avatar of another agent through the own route', async () => {
      const ada = await withAvatar();
      const root = await anAgent([], { tenantAdmin: true });
      expectErr(await removeOwn().execute({ actor: actorOf(root, true), agentId: ada.id }), SelfOnlyOperationError);
    });

    it('lets a tenant admin remove another agent avatar with a reason that is audited', async () => {
      const ada = await withAvatar();
      const root = await anAgent([], { tenantAdmin: true });
      expectOk(await removeOther().execute({ actor: actorOf(root, true), agentId: ada.id, reason: 'INAPPROPRIATE' }));
      expect(avatars.keys()).toEqual([]);
      expect(agents.outbox.map((e) => [e.payload, e.actor])).toEqual([[{ agentId: ada.id, avatarVersion: 2, reason: 'INAPPROPRIATE', removedBy: root.id }, { type: 'AGENT', id: root.id }]]);
    });

    it('refuses an agent that is not a tenant admin, and a reason outside the closed set', async () => {
      const ada = await withAvatar();
      const grace = await anAgent();
      const root = await anAgent([], { tenantAdmin: true });
      expectErr(await removeOther().execute({ actor: actorOf(grace), agentId: ada.id, reason: 'INAPPROPRIATE' }), InsufficientRoleError);
      expect(expectErr(await removeOther().execute({ actor: actorOf(root, true), agentId: ada.id, reason: 'she is rude' }), InvalidAgentDataError).field).toBe('reason');
      expect((await stored(ada)).avatar).toEqual({ version: 2, storageId: expect.any(String) });
    });
  });

  describe('EraseDeactivatedAgentProfile (ADR-0102 §9.2)', () => {
    const deactivatedWithProfile = async (): Promise<Agent> => {
      const ada = await anAgent();
      expectOk(await changeAvatar().execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'UPLOAD', bytes: PNG } }));
      expectOk(await preferences().execute({ actor: actorOf(ada), agentId: ada.id, preferences: { theme: 'dark', notifications: { CUSTOMER_MESSAGE: { PANEL: false } } } }));
      const agent = (await agents.findById(ada.id)).unwrap();
      expectOk(agent.deactivate(system()));
      expectOk(await agents.save(agent));
      agents.outbox.length = 0;
      return agent;
    };
    const command = (agent: Agent) => ({ tenantId: TEST_TENANT_ID, agentId: agent.id, causationId: '00000000-0000-7000-8000-0000000000ce' });

    it('erases the image, its bytes and the preferences, recorded by the system as the cause of the deactivation', async () => {
      const ada = await deactivatedWithProfile();
      expect(expectOk(await erase().execute(command(ada)))).toEqual({ erased: true });
      expect(await stored(ada)).toMatchObject({ avatar: null, preferences: DEFAULT_AGENT_PREFERENCES, displayName: 'Ada' });
      expect(avatars.keys()).toEqual([]);
      expect(agents.outbox.map((e) => [e.type, e.payload, e.actor.type, e.causationId])).toEqual([
        ['identity.agent-avatar-removed', { agentId: ada.id, avatarVersion: 2 }, 'SYSTEM', '00000000-0000-7000-8000-0000000000ce'],
        ['identity.agent-preferences-updated', { agentId: ada.id, keys: ['theme', 'notifications'] }, 'SYSTEM', '00000000-0000-7000-8000-0000000000ce'],
      ]);
    });

    it('is idempotent: a second delivery erases and records nothing', async () => {
      const ada = await deactivatedWithProfile();
      expectOk(await erase().execute(command(ada)));
      agents.outbox.length = 0;
      expect(expectOk(await erase().execute(command(ada)))).toEqual({ erased: false });
      expect(agents.outbox).toEqual([]);
    });

    it('answers nothing erased for an agent that does not exist', async () => {
      expect(expectOk(await erase().execute({ tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-000000000999' }))).toEqual({ erased: false });
    });

    it('keeps the erasure when the bytes cannot be deleted, leaving them to the sweep', async () => {
      const ada = await deactivatedWithProfile();
      avatars.failDeletes = true;
      expectOk(await erase().execute(command(ada)));
      expect((await stored(ada)).avatar).toBeNull();
      expect(cleanups.keys()).toEqual([`${TEST_TENANT_ID}/${ada.id}/2`]);
    });

    describe('a reactivation before the erasure ran (ReactivateAgent)', () => {
      const reactivate = () => new ReactivateAgent(agents, new AgentAdministrationPolicy(), new InMemoryUnitOfWork(), contexts, bytes());
      const anAdmin = async (): Promise<ActorRef> => actorOf(await anAgent([], { tenantAdmin: true }), true);
      const byAdmin = (admin: ActorRef) => ({ type: 'AGENT', id: admin.type === 'AGENT' ? admin.agentId : null });

      it('brings the agent back with initials and default preferences, erased with the reactivation and its bytes deleted after the commit', async () => {
        const ada = await deactivatedWithProfile();
        const admin = await anAdmin();
        expectOk(await reactivate().execute({ actor: admin, agentId: ada.id }));
        expect(await stored(ada)).toMatchObject({ active: true, avatar: null, preferences: DEFAULT_AGENT_PREFERENCES, displayName: 'Ada' });
        expect(avatars.keys()).toEqual([]);
        expect(agents.outbox.map((e) => [e.type, e.payload, e.actor])).toEqual([
          ['identity.agent-avatar-removed', { agentId: ada.id, avatarVersion: 2 }, byAdmin(admin)],
          ['identity.agent-preferences-updated', { agentId: ada.id, keys: ['theme', 'notifications'] }, byAdmin(admin)],
          ['identity.agent-reactivated', { agentId: ada.id }, byAdmin(admin)],
        ]);
      });

      it('leaves the erasure that follows the deactivation nothing to do: it runs later and changes nothing', async () => {
        const ada = await deactivatedWithProfile();
        expectOk(await reactivate().execute({ actor: await anAdmin(), agentId: ada.id }));
        agents.outbox.length = 0;
        expect(expectOk(await erase().execute(command(ada)))).toEqual({ erased: false });
        expect(agents.outbox).toEqual([]);
      });

      it('keeps the reactivation when the bytes cannot be deleted, leaving them to the sweep', async () => {
        const ada = await deactivatedWithProfile();
        avatars.failDeletes = true;
        expectOk(await reactivate().execute({ actor: await anAdmin(), agentId: ada.id }));
        expect(await stored(ada)).toMatchObject({ active: true, avatar: null });
        expect(cleanups.keys()).toEqual([`${TEST_TENANT_ID}/${ada.id}/2`]);
      });

      it('deletes no bytes when the reactivation does not commit', async () => {
        const ada = await deactivatedWithProfile();
        const admin = await anAdmin();
        vi.spyOn(agents, 'save').mockResolvedValueOnce(Err(new ConcurrencyError('Agent', ada.id)));
        expectErr(await reactivate().execute({ actor: admin, agentId: ada.id }), ConcurrencyError);
        expect(await stored(ada)).toMatchObject({ active: false, avatar: { version: 2 } });
        expect(avatars.keys()).toEqual([`${TEST_TENANT_ID}/${ada.id}/2`]);
      });
    });
  });

  describe('SweepOrphanAgentAvatars (ADR-0102 §9.3)', () => {
    const PAST_GRACE = { milliseconds: ORPHAN_AVATAR_GRACE_MS + 1 };

    it('deletes the bytes of a noted version the agent no longer holds, after the grace, and keeps its current one', async () => {
      const ada = await anAgent();
      expectOk(await changeAvatar().execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'UPLOAD', bytes: PNG } }));
      avatars.failDeletes = true;
      const current = expectOk(await changeAvatar().execute({ actor: actorOf(ada), agentId: ada.id, image: { kind: 'UPLOAD', bytes: PNG } }));
      avatars.failDeletes = false;
      await cleanups.note(avatarKeyOf(TEST_TENANT_ID, ada.id, (await stored(ada)).avatar!), clock.now()); // a stale note of the current image
      expect((await sweep().execute(TEST_TENANT_ID)).kind).toBe('RESCHEDULED');
      expect(avatars.keys()).toHaveLength(2); // nothing is judged before its grace
      clock.advance(PAST_GRACE);
      await sweep().execute(TEST_TENANT_ID);
      expect(avatars.keys()).toEqual([`${TEST_TENANT_ID}/${ada.id}/${current.avatarVersion}`]);
      expect(cleanups.keys()).toEqual([]);
      expect(logger.infos).toContainEqual({ event: 'orphan_agent_avatars_swept', fields: { checked: 2, deleted: 1 } });
    });

    it('deletes the bytes of an agent that no longer exists', async () => {
      const key = { tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-000000000999', version: 3 };
      await avatars.put(key, { webp256: Uint8Array.of(1), webp64: Uint8Array.of(2) });
      await cleanups.note(key, clock.now());
      clock.advance(PAST_GRACE);
      await sweep().execute(TEST_TENANT_ID);
      expect(avatars.keys()).toEqual([]);
    });

    it('keeps the row when the store fails, so the retried task deletes it then', async () => {
      const key = { tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-000000000999', version: 3 };
      await cleanups.note(key, clock.now());
      clock.advance(PAST_GRACE);
      avatars.failDeletes = true;
      await expect(sweep().execute(TEST_TENANT_ID)).rejects.toThrow();
      expect(cleanups.keys()).toHaveLength(1);
    });

    it('looks again when the oldest note is due, or in a day when nothing is noted; never completes', async () => {
      expect(await sweep().execute(TEST_TENANT_ID)).toEqual({ kind: 'RESCHEDULED', runAt: new Date(clock.now().getTime() + 24 * 60 * 60 * 1000) });
      const at = clock.now();
      await cleanups.note({ tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-000000000999', version: 1 }, at);
      expect(await sweep().execute(TEST_TENANT_ID)).toEqual({ kind: 'RESCHEDULED', runAt: new Date(at.getTime() + ORPHAN_AVATAR_GRACE_MS) });
    });
  });

  describe('UpdateOwnPreferences', () => {
    it('merges and stores the preferences, answering the changed keys', async () => {
      const ada = await anAgent();
      expect(expectOk(await preferences().execute({ actor: actorOf(ada), agentId: ada.id, preferences: { theme: 'dark', inboxLayout: 'kanban' } }))).toMatchObject({ changed: ['theme', 'inboxLayout'] });
      expect((await stored(ada)).preferences).toEqual({ ...DEFAULT_AGENT_PREFERENCES, theme: 'dark', inboxLayout: 'kanban' });
      expect(agents.outbox.map((e) => e.payload)).toEqual([{ agentId: ada.id, keys: ['theme', 'inboxLayout'] }]);
    });

    it('refuses an unknown value and stores nothing', async () => {
      const ada = await anAgent();
      expectErr(await preferences().execute({ actor: actorOf(ada), agentId: ada.id, preferences: { theme: 'dark', locale: 'fr' } }), InvalidAgentPreferencesError);
      expect((await stored(ada)).preferences).toEqual(DEFAULT_AGENT_PREFERENCES);
      expect(agents.outbox).toEqual([]);
    });

    it('refuses the preferences of another agent', async () => {
      const ada = await anAgent();
      const grace = await anAgent();
      expectErr(await preferences().execute({ actor: actorOf(grace), agentId: ada.id, preferences: { theme: 'dark' } }), SelfOnlyOperationError);
    });
  });

  describe('RenameAgent', () => {
    it('lets a tenant admin rename an agent whose only identity is a Google personal account', async () => {
      await googlePersonal();
      const ada = await anAgent([{ provider: 'google', subject: 'g' }]);
      const root = await anAgent([], { tenantAdmin: true });
      expectOk(await rename().execute({ actor: actorOf(root, true), agentId: ada.id, displayName: 'Ada Lovelace' }));
      expect((await stored(ada)).displayName).toBe('Ada Lovelace');
      expect(agents.outbox.map((e) => e.payload)).toEqual([{ agentId: ada.id, renamedBy: root.id }]);
    });

    it.each([
      ['an OIDC provider', () => aProvider(), 'acme-sso'],
      ['a Google Workspace provider', () => aProvider({ kind: 'GOOGLE_WORKSPACE', slug: 'workspace', issuer: GOOGLE_ISSUER, allowedDomains: ['acme.example.com'] }), 'workspace'],
      ['the product bridge', () => aBridge(), 'acme-bridge'],
    ])('refuses while the agent holds an identity at %s', async (_, create, slug) => {
      await create();
      const ada = await anAgent([{ provider: slug, subject: 't' }]);
      const root = await anAgent([], { tenantAdmin: true });
      expectErr(await rename().execute({ actor: actorOf(root, true), agentId: ada.id, displayName: 'Ada Lovelace' }), DisplayNameManagedByProviderError);
      expect((await stored(ada)).displayName).toBe('Ada');
    });

    it('refuses an agent that is not a tenant admin, and an invalid name', async () => {
      const ada = await anAgent();
      const root = await anAgent([], { tenantAdmin: true });
      expectErr(await rename().execute({ actor: actorOf(ada), agentId: ada.id, displayName: 'Queen Ada' }), InsufficientRoleError);
      expectErr(await rename().execute({ actor: actorOf(root, true), agentId: ada.id, displayName: 'Ada\u0000' }), InvalidAgentDataError);
      expect(agents.outbox).toEqual([]);
    });
  });

  describe('UnlinkOwnIdentity', () => {
    const POLICY = { maxSeconds: 36_000, idleSeconds: 7_200 };
    const openSession = async (agent: Agent, identity: LinkedIdentity, hash: string): Promise<AgentSession> => {
      const session = expectOk(AgentSession.open({ agentId: agent.id, ...identity, tokenHash: hash.repeat(64) }, POLICY, system()));
      expectOk(await sessions.save(session));
      sessions.outbox.length = 0;
      return session;
    };
    const current = { provider: 'acme-sso', subject: 's' };

    // ADR-0131 §5: a leaked token must not lock its agent out by unlinking the identities it signs in with.
    it('refuses a request that came through a personal access token, and unlinks nothing; the session path of the same agent still unlinks', async () => {
      await aProvider();
      await aBridge();
      const ada = await anAgent([current, { provider: 'acme-bridge', subject: 'b' }]);
      const byToken: ActorRef = { ...actorOf(ada), credential: 'PERSONAL_ACCESS_TOKEN' } as ActorRef;
      expectErr(await unlink().execute({ actor: byToken, agentId: ada.id, provider: 'acme-bridge', currentSession: current }), PersonalAccessTokenNotAllowedError);
      expect((await stored(ada)).identities).toHaveLength(2);
      expect(agents.outbox).toEqual([]);
      expectOk(await unlink().execute({ actor: actorOf(ada), agentId: ada.id, provider: 'acme-bridge', currentSession: current }));
      expect((await stored(ada)).identities).toEqual([current]);
    });

    it('unlinks the identity and revokes the sessions opened with it, keeping the current one', async () => {
      await aProvider();
      await aBridge();
      const ada = await anAgent([current, { provider: 'acme-bridge', subject: 'b' }]);
      const kept = await openSession(ada, current, 'a');
      const gone = await openSession(ada, { provider: 'acme-bridge', subject: 'b' }, 'b');
      expectOk(await unlink().execute({ actor: actorOf(ada), agentId: ada.id, provider: 'acme-bridge', currentSession: current }));
      expect((await stored(ada)).identities).toEqual([current]);
      expect(agents.outbox.map((e) => [e.type, e.payload])).toEqual([['identity.identity-unlinked', { agentId: ada.id, provider: 'acme-bridge' }]]);
      expect(sessions.snapshots().map((s) => [s.id, s.revokedReason])).toEqual([[kept.id, null], [gone.id, 'AGENT_UNAVAILABLE']]);
    });

    // ADR-0102 §4.2: the last sign-in is the identity's; once the agent no longer holds it, its record goes with it.
    it('forgets the last sign-in of the identities it unlinks, and keeps the others', async () => {
      await aProvider();
      await aBridge();
      const ada = await anAgent([current, { provider: 'acme-bridge', subject: 'b' }, { provider: 'acme-bridge', subject: 'b2' }]);
      const at = new Date('2026-11-07T10:00:00.000Z');
      for (const identity of [current, { provider: 'acme-bridge', subject: 'b' }, { provider: 'acme-bridge', subject: 'b2' }]) await signIns.record(ada.id, identity, at);
      expectOk(await unlink().execute({ actor: actorOf(ada), agentId: ada.id, provider: 'acme-bridge', currentSession: current }));
      expect(await signIns.of(ada.id)).toEqual([{ ...current, at }]);
    });

    it('keeps every last sign-in when the unlink is refused', async () => {
      await aProvider();
      await aBridge();
      const ada = await anAgent([current, { provider: 'acme-bridge', subject: 'b' }]);
      const at = new Date('2026-11-07T10:00:00.000Z');
      await signIns.record(ada.id, current, at);
      expectErr(await unlink().execute({ actor: actorOf(ada), agentId: ada.id, provider: 'acme-sso', currentSession: current }), CurrentSessionIdentityCannotBeUnlinkedError);
      expect(await signIns.of(ada.id)).toEqual([{ ...current, at }]);
    });

    it.each([
      ['the identity of the current session', 'acme-sso', CurrentSessionIdentityCannotBeUnlinkedError],
      ['the only identity at an active provider', 'acme-bridge', LastIdentityCannotBeUnlinkedError],
    ])('refuses %s and changes nothing', async (_, provider, error) => {
      await aProvider();
      await aBridge();
      await disable('acme-sso');
      const ada = await anAgent([current, { provider: 'acme-bridge', subject: 'b' }]);
      const result = await unlink().execute({ actor: actorOf(ada), agentId: ada.id, provider, currentSession: current });
      expect(result.isErr() && result.unwrapErr()).toBeInstanceOf(error);
      expect((await stored(ada)).identities).toHaveLength(2);
      expect(agents.outbox).toEqual([]);
    });

    it('refuses to unlink the identity of another agent', async () => {
      const ada = await anAgent([current]);
      const root = await anAgent([], { tenantAdmin: true });
      expectErr(await unlink().execute({ actor: actorOf(root, true), agentId: ada.id, provider: 'acme-sso', currentSession: current }), SelfOnlyOperationError);
    });
  });

  describe('LinkOwnIdentity', () => {
    // ADR-0131 §5: a leaked token must not attach its holder's own account to the agent.
    it('refuses a request that came through a personal access token, and links nothing; the session path of the same agent still links', async () => {
      await aProvider();
      const ada = await anAgent();
      const byToken: ActorRef = { ...actorOf(ada), credential: 'PERSONAL_ACCESS_TOKEN' } as ActorRef;
      expectErr(await link().execute({ actor: byToken, agentId: ada.id, identity: { provider: 'acme-sso', subject: 's' } }), PersonalAccessTokenNotAllowedError);
      expect((await stored(ada)).identities).toEqual([]);
      expectOk(await link().execute({ actor: actorOf(ada), agentId: ada.id, identity: { provider: 'acme-sso', subject: 's' } }));
      expect((await stored(ada)).identities).toHaveLength(1);
    });

    it('links a verified identity of an active provider to the agent of the session', async () => {
      await aProvider();
      await aBridge();
      const ada = await anAgent([{ provider: 'acme-bridge', subject: 'b' }]);
      expectOk(await link().execute({ actor: actorOf(ada), agentId: ada.id, identity: { provider: 'acme-sso', subject: 's' } }));
      expect((await stored(ada)).identities).toEqual([{ provider: 'acme-bridge', subject: 'b' }, { provider: 'acme-sso', subject: 's' }]);
      expect(agents.outbox.map((e) => [e.type, e.payload])).toEqual([['identity.identity-linked', { agentId: ada.id, provider: 'acme-sso' }]]);
    });

    it('refuses an identity another agent holds', async () => {
      await aProvider();
      await anAgent([{ provider: 'acme-sso', subject: 's' }]);
      const ada = await anAgent();
      expectErr(await link().execute({ actor: actorOf(ada), agentId: ada.id, identity: { provider: 'acme-sso', subject: 's' } }), IdentityAlreadyLinkedError);
    });

    it('refuses a provider that is not active in the organization, and another agent', async () => {
      await aProvider();
      await disable('acme-sso');
      const ada = await anAgent();
      const grace = await anAgent();
      expect(expectErr(await link().execute({ actor: actorOf(ada), agentId: ada.id, identity: { provider: 'acme-sso', subject: 's' } }), InvalidAgentDataError).field).toBe('provider');
      expectErr(await link().execute({ actor: actorOf(grace), agentId: ada.id, identity: { provider: 'acme-sso', subject: 's' } }), SelfOnlyOperationError);
    });
  });
});
