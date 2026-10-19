import { createHash, randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentIdentityProviderRepository } from '../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { InMemoryAgentInvitationStore } from '../../../../test/in-memory/in-memory-agent-invitation.store.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { AgentIdentityProvider } from '../../domain/agent-identity-provider.js';
import type { CreateOidcProviderInput } from '../../domain/agent-identity-provider.js';
import { Agent } from '../../domain/agent.js';
import { AgentInactiveError, AgentNotFoundError, InsufficientRoleError, InvitationProviderNotAllowedError } from '../../domain/identity.errors.js';
import { GOOGLE_ISSUER, NO_JIT } from '../../domain/oidc-settings.js';
import { AgentAdministrationPolicy } from '../agent-administration.policy.js';
import { AGENT_INVITATION_TTL_SECONDS, IssueAgentInvitation, RevokeAgentInvitation } from '../agent-invitations.js';

const ADMIN_ID = '00000000-0000-7000-8000-00000000ad01';
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin: true, memberships: [], teamIds: [] };
const productAdmin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'pa', tenantAdmin: false, memberships: [{ productId: '00000000-0000-7000-8000-0000000000aa', role: 'PRODUCT_ADMIN' }], teamIds: [] };

describe('agent invitations: IssueAgentInvitation and RevokeAgentInvitation (ADR-0069)', () => {
  let clock: FakeClock;
  let agents: InMemoryAgentRepository;
  let providers: InMemoryAgentIdentityProviderRepository;
  let invitations: InMemoryAgentInvitationStore;
  let events: InMemoryEventRecorder;
  let issue: IssueAgentInvitation;
  let revoke: RevokeAgentInvitation;
  let contexts: DefaultDomainContextFactory;
  // The sign-in secrets as the infrastructure makes them (the application layer cannot import it): 256 random bits, base64url; SHA-256, hex.
  const secrets = { random: () => randomBytes(32).toString('base64url'), digestOf: (value: string) => createHash('sha256').update(value, 'utf8').digest('hex') };

  beforeEach(() => {
    clock = new FakeClock();
    agents = new InMemoryAgentRepository();
    providers = new InMemoryAgentIdentityProviderRepository();
    invitations = new InMemoryAgentInvitationStore();
    events = new InMemoryEventRecorder();
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    const policy = new AgentAdministrationPolicy();
    const uow = new InMemoryUnitOfWork();
    issue = new IssueAgentInvitation(agents, providers, invitations, secrets, events, policy, uow, contexts);
    revoke = new RevokeAgentInvitation(agents, invitations, events, policy, uow, contexts);
  });

  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const anAgent = async (active = true): Promise<string> => {
    const agent = expectOk(Agent.register({ displayName: 'Ada' }, system()));
    if (!active) expectOk(agent.deactivate(system()));
    expectOk(await agents.save(agent));
    return agent.id;
  };
  const aProvider = async (overrides: Partial<CreateOidcProviderInput> = {}, enabled = true): Promise<AgentIdentityProvider> => {
    const provider = expectOk(AgentIdentityProvider.createOidc({
      kind: 'GOOGLE', slug: 'google', displayName: 'Google', issuer: GOOGLE_ISSUER, clientId: 'tasuke.apps.googleusercontent.com', credentials: { method: 'client_secret_basic', secret: 'sealed' as SealedSecret },
      redirectUris: ['https://desk.example.com/auth/oidc/callback'], allowedDomains: [], jit: NO_JIT,
      endpoints: { authorizationEndpoint: `${GOOGLE_ISSUER}/o/oauth2/v2/auth`, tokenEndpoint: 'https://oauth2.googleapis.com/token', jwksUri: 'https://www.googleapis.com/oauth2/v3/certs' }, ...overrides,
    }, system()));
    if (!enabled) expectOk(provider.disable(system()));
    expectOk(await providers.save(provider));
    return provider;
  };
  const types = () => events.events.map((e) => e.type);

  describe('issuing', () => {
    it('keeps only the digest of a fresh 256-bit value, bound to the provider, for 72 hours, and answers the value once', async () => {
      const [agentId, provider] = [await anAgent(), await aProvider()];
      const issued = expectOk(await issue.execute({ actor: admin, agentId, provider: 'google' }));
      expect(issued.invitation).toMatch(/^[A-Za-z0-9_-]{43,}$/);
      expect(issued.expiresAt).toEqual(new Date(clock.now().getTime() + AGENT_INVITATION_TTL_SECONDS * 1000));
      expect(AGENT_INVITATION_TTL_SECONDS).toBe(72 * 3600);
      const kept = (await invitations.findValid(secrets.digestOf(issued.invitation), clock.now())).unwrap();
      expect(kept).toMatchObject({ agentId, providerId: provider.id, issuedBy: ADMIN_ID, createdAt: clock.now(), expiresAt: issued.expiresAt });
      expect(JSON.stringify(kept)).not.toContain(issued.invitation);
    });

    it('records who issued it, for which agent and provider, never the value or its digest', async () => {
      const agentId = await anAgent();
      await aProvider();
      const issued = expectOk(await issue.execute({ actor: admin, agentId, provider: 'google' }));
      const kept = (await invitations.findValid(secrets.digestOf(issued.invitation), clock.now())).unwrap();
      expect(events.events).toHaveLength(1);
      expect(events.events[0]).toMatchObject({
        type: 'identity.agent-invitation-issued',
        aggregateType: 'Agent',
        aggregateId: agentId,
        actor: { type: 'AGENT', id: ADMIN_ID },
        payload: { agentId, invitationId: kept.id, provider: 'google', expiresAt: issued.expiresAt.toISOString() },
      });
      expect(JSON.stringify(events.events)).not.toMatch(new RegExp(`${issued.invitation}|${kept.digest}`));
    });

    it('replaces the live invitation of the agent: the old value stops working and its revocation says REPLACED', async () => {
      const agentId = await anAgent();
      await aProvider();
      const first = expectOk(await issue.execute({ actor: admin, agentId, provider: 'google' }));
      const firstId = (await invitations.findValid(secrets.digestOf(first.invitation), clock.now())).unwrap().id;
      clock.advance({ minutes: 5 });
      const second = expectOk(await issue.execute({ actor: admin, agentId, provider: 'google' }));
      expect(second.invitation).not.toBe(first.invitation);
      expect((await invitations.findValid(secrets.digestOf(first.invitation), clock.now())).isNone()).toBe(true);
      expect((await invitations.findValid(secrets.digestOf(second.invitation), clock.now())).isSome()).toBe(true);
      expect(types()).toEqual(['identity.agent-invitation-issued', 'identity.agent-invitation-revoked', 'identity.agent-invitation-issued']);
      expect(events.events[1]?.payload).toEqual({ agentId, invitationId: firstId, reason: 'REPLACED' });
    });

    it('says nothing was replaced when the previous invitation had already expired', async () => {
      const agentId = await anAgent();
      await aProvider();
      expectOk(await issue.execute({ actor: admin, agentId, provider: 'google' }));
      clock.advance({ seconds: AGENT_INVITATION_TTL_SECONDS });
      expectOk(await issue.execute({ actor: admin, agentId, provider: 'google' }));
      expect(types()).toEqual(['identity.agent-invitation-issued', 'identity.agent-invitation-issued']);
    });

    it.each([
      ['GOOGLE_WORKSPACE', { kind: 'GOOGLE_WORKSPACE', slug: 'workspace', allowedDomains: ['acme.example.com'] }, 'workspace'],
      ['OIDC', { kind: 'OIDC', slug: 'acme-entra', issuer: 'https://login.acme.example.com' }, 'acme-entra'],
    ] as const)('accepts a usable %s provider', async (_, overrides, slug) => {
      const agentId = await anAgent();
      await aProvider(overrides);
      expectOk(await issue.execute({ actor: admin, agentId, provider: slug }));
    });

    it('refuses a provider that cannot invite (unknown, a bridge, disabled), writing nothing', async () => {
      const agentId = await anAgent();
      const bridge = expectOk(AgentIdentityProvider.create({ slug: 'acme-sso', displayName: 'Acme', issuer: 'https://login.acme.example.com', jwksUri: 'https://login.acme.example.com/jwks', ssoUrl: 'https://login.acme.example.com/sso' }, system()));
      expectOk(await providers.save(bridge));
      await aProvider({ slug: 'old-google' }, false);
      for (const provider of ['nowhere', 'acme-sso', 'old-google']) {
        expect(expectErr(await issue.execute({ actor: admin, agentId, provider }), InvitationProviderNotAllowedError).problemField).toEqual({ field: 'provider' });
      }
      expect(events.events).toEqual([]);
      expect((await invitations.expiriesOf([agentId], clock.now())).size).toBe(0);
    });

    it('refuses a deactivated agent (409) and an agent that does not exist (404), writing nothing', async () => {
      await aProvider();
      const gone = await anAgent(false);
      expectErr(await issue.execute({ actor: admin, agentId: gone, provider: 'google' }), AgentInactiveError);
      expectErr(await issue.execute({ actor: admin, agentId: '00000000-0000-7000-8000-0000000000ff', provider: 'google' }), AgentNotFoundError);
      expectErr(await issue.execute({ actor: admin, agentId: 'ada@example.test', provider: 'google' }), AgentNotFoundError);
      expect(events.events).toEqual([]);
    });

    it('finds the agent by any spelling of its id', async () => {
      const agentId = await anAgent();
      await aProvider();
      expectOk(await issue.execute({ actor: admin, agentId: agentId.toUpperCase(), provider: 'google' }));
      expect((await invitations.expiriesOf([agentId], clock.now())).size).toBe(1);
    });

    it('lets an admin invite themselves, as linking does (ADR-0069 §1)', async () => {
      await aProvider();
      const self = await anAgent();
      expectOk(await issue.execute({ actor: { ...admin, agentId: self }, agentId: self, provider: 'google' }));
    });

    it('answers a concurrent issue that won the race as a conflict, recording nothing', async () => {
      const agentId = await anAgent();
      await aProvider();
      invitations.issue = () => Promise.resolve(Err(new ConcurrencyError('AgentInvitation', agentId)));
      expectErr(await issue.execute({ actor: admin, agentId, provider: 'google' }), ConcurrencyError);
      expect(events.events).toEqual([]);
    });
  });

  describe('revoking', () => {
    it('removes the live invitation and records REVOKED by the admin', async () => {
      const agentId = await anAgent();
      await aProvider();
      const issued = expectOk(await issue.execute({ actor: admin, agentId, provider: 'google' }));
      const id = (await invitations.findValid(secrets.digestOf(issued.invitation), clock.now())).unwrap().id;
      expectOk(await revoke.execute({ actor: admin, agentId }));
      expect((await invitations.findValid(secrets.digestOf(issued.invitation), clock.now())).isNone()).toBe(true);
      expect(events.events[1]).toMatchObject({ type: 'identity.agent-invitation-revoked', aggregateId: agentId, actor: { type: 'AGENT', id: ADMIN_ID }, payload: { agentId, invitationId: id, reason: 'REVOKED' } });
    });

    it('is idempotent: nothing live to revoke (none, expired, any spelling) is no error and records nothing', async () => {
      const agentId = await anAgent();
      await aProvider();
      expectOk(await revoke.execute({ actor: admin, agentId }));
      expectOk(await issue.execute({ actor: admin, agentId, provider: 'google' }));
      clock.advance({ seconds: AGENT_INVITATION_TTL_SECONDS });
      expectOk(await revoke.execute({ actor: admin, agentId: agentId.toUpperCase() }));
      expect(types()).toEqual(['identity.agent-invitation-issued']);
    });

    it('does not find an agent that does not exist, as the other agent routes (404), without repeating what was typed', async () => {
      expectErr(await revoke.execute({ actor: admin, agentId: '00000000-0000-7000-8000-0000000000ff' }), AgentNotFoundError);
      expect(expectErr(await revoke.execute({ actor: admin, agentId: 'ada@example.test' }), AgentNotFoundError).message).not.toContain('ada@example.test');
      expect(events.events).toEqual([]);
    });
  });

  describe('who may', () => {
    it.each<[string, ActorRef]>([
      ['a PRODUCT_ADMIN (ADR-0069 §1)', productAdmin],
      ['an AGENT', { ...productAdmin, memberships: [{ productId: '00000000-0000-7000-8000-0000000000aa', role: 'AGENT' }] }],
      ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }],
    ])('refuses %s, before anything is read or written', async (_, actor) => {
      const agentId = await anAgent();
      await aProvider();
      expectErr(await issue.execute({ actor, agentId, provider: 'google' }), InsufficientRoleError);
      expectErr(await revoke.execute({ actor, agentId }), InsufficientRoleError);
      expect(events.events).toEqual([]);
    });
  });
});
