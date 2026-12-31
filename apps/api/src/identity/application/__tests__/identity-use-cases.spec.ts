import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryAgentIdentityProviderRepository } from '../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { AgentIdentityProvider } from '../../domain/agent-identity-provider.js';
import type { LinkedIdentity } from '../../domain/agent.js';
import { ensureAdminsCanStillSignIn } from '../protect-last-tenant-admin.js';
import { FakeProductExistence } from '../../../../test/fakes/fake-product-existence.js';
import { InMemoryAgentSessionRepository } from '../../../../test/in-memory/in-memory-agent-session.repository.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryAgentInvitationStore } from '../../../../test/in-memory/in-memory-agent-invitation.store.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryPersonalAccessTokenRepository } from '../../../../test/in-memory/in-memory-personal-access-token.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Agent } from '../../domain/agent.js';
import { AgentSession } from '../../domain/agent-session.js';
import {
  AgentNotFoundError,
  IdentityAlreadyLinkedError,
  InsufficientRoleError,
  InvalidAgentDataError,
  LastTenantAdminError,
  LastSigningInTenantAdminError,
  MembershipNotFoundError,
  SelfAdministrationNotAllowedError,
} from '../../domain/identity.errors.js';
import { AgentAdministrationPolicy } from '../agent-administration.policy.js';
import { DeactivateAgent } from '../deactivate-agent.js';
import { ReactivateAgent } from '../reactivate-agent.js';
import { GrantKnowledgeRole } from '../grant-knowledge-role.js';
import { GrantProductRole } from '../grant-product-role.js';
import { LinkAgentIdentity } from '../link-agent-identity.js';
import { RegisterAgent } from '../register-agent.js';
import { RevokeKnowledgeRole } from '../revoke-knowledge-role.js';
import { RevokeProductRole } from '../revoke-product-role.js';
import { SetBulletinPublisher } from '../set-bulletin-publisher.js';
import { SetPrivacyOfficer } from '../set-privacy-officer.js';
import { SetTenantAdmin } from '../set-tenant-admin.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
/** An id with letters in it: its upper case spelling is another text for the same id. */
const LETTERS = '00000000-0000-7000-8000-00000000abcd';

describe('identity use cases', () => {
  let agents: InMemoryAgentRepository;
  let admin: ActorRef;
  let uses: ReturnType<typeof build>;
  let products: FakeProductExistence;
  let sessions: InMemoryAgentSessionRepository;
  let providers: InMemoryAgentIdentityProviderRepository;
  let invitations: InMemoryAgentInvitationStore;
  let recorded: InMemoryEventRecorder;

  function build(repo: InMemoryAgentRepository) {
    const args = [repo, new AgentAdministrationPolicy(), new InMemoryUnitOfWork(), new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator())] as const;
    return {
      register: new RegisterAgent(...args),
      link: new LinkAgentIdentity(...args, invitations, recorded),
      grant: new GrantProductRole(repo, products, args[1], args[2], args[3]),
      revoke: new RevokeProductRole(...args),
      grantKnowledge: new GrantKnowledgeRole(repo, products, args[1], args[2], args[3]),
      revokeKnowledge: new RevokeKnowledgeRole(...args),
      setPublisher: new SetBulletinPublisher(...args),
      setPrivacyOfficer: new SetPrivacyOfficer(...args),
      setAdmin: new SetTenantAdmin(...args, providers),
      deactivate: new DeactivateAgent(...args, sessions, providers, invitations, recorded, new InMemoryPersonalAccessTokenRepository()),
      reactivate: new ReactivateAgent(...args, { discard: () => Promise.resolve() }), // the image bytes: agent-profile-use-cases.spec.ts
    };
  }
  const eventTypes = () => agents.outbox.map((e) => e.type);

  beforeEach(() => {
    agents = new InMemoryAgentRepository();
    sessions = new InMemoryAgentSessionRepository();
    providers = new InMemoryAgentIdentityProviderRepository();
    invitations = new InMemoryAgentInvitationStore();
    recorded = new InMemoryEventRecorder();
    products = new FakeProductExistence([PRODUCT]);
    uses = build(agents);
    admin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'admin-1', tenantAdmin: true, memberships: [], teamIds: [] };
  });
  const registerAgent = async (name = 'Ada') => expectOk(await uses.register.execute({ actor: admin, displayName: name, email: `${name}@example.test` })).agentId;

  it('RegisterAgent creates an agent with its event, stamped with the acting admin', async () => {
    const id = await registerAgent();
    expect(eventTypes()).toEqual(['identity.agent-registered']);
    expect(agents.outbox[0]).toMatchObject({ aggregateId: id, actor: { type: 'AGENT', id: 'admin-1' } });
    expect((await agents.findById(id)).unwrap().toSnapshot().email).toBe('ada@example.test');
  });

  it('RegisterAgent rejects invalid data', async () => {
    expectErr(await uses.register.execute({ actor: admin, displayName: ' ' }), InvalidAgentDataError);
    expect(agents.outbox).toEqual([]);
  });

  it('LinkAgentIdentity links, and rejects an identity another agent owns or an unknown agent', async () => {
    const [ada, grace] = [await registerAgent('Ada'), await registerAgent('Grace')];
    expectOk(await uses.link.execute({ actor: admin, agentId: ada, provider: 'google', subject: 's-1' }));
    expectErr(await uses.link.execute({ actor: admin, agentId: grace, provider: 'google', subject: 's-1' }), IdentityAlreadyLinkedError);
    expectErr(await uses.link.execute({ actor: admin, agentId: 'missing', provider: 'google', subject: 's-2' }), AgentNotFoundError);
    expect((await agents.findActive('google', 's-1')).unwrap().agentId).toBe(ada);
  });

  // ADR-0069 §5: a link by hand or a deactivation burns the live invitation of the agent, in the same unit of work, and says why.
  describe('the live invitation of the agent', () => {
    const FUTURE = new Date('2026-01-04T00:00:00.000Z'); // the fake clock of the use cases stands at 2026-01-01
    const invite = async (agentId: string, expiresAt = FUTURE): Promise<void> => {
      expectOk(await invitations.issue({ digest: `digest-of-${agentId}`, id: `invitation-of-${agentId}`, agentId, providerId: 'p', issuedBy: 'admin-1', createdAt: new Date('2025-12-31T00:00:00.000Z'), expiresAt }));
    };
    const live = async (agentId: string): Promise<boolean> => (await invitations.expiriesOf([agentId], new Date('2026-01-01T00:00:00.000Z'))).has(agentId);

    it.each([
      ['a link by hand', 'IDENTITY_LINKED', (id: string) => uses.link.execute({ actor: admin, agentId: id, provider: 'google', subject: 's-1' })],
      ['a deactivation', 'AGENT_DEACTIVATED', (id: string) => uses.deactivate.execute({ actor: admin, agentId: id })],
    ])('is burned by %s, recorded with reason %s by the acting admin', async (_, reason, change) => {
      const id = await registerAgent();
      await invite(id);
      expectOk(await change(id));
      expect(await live(id)).toBe(false);
      expect(recorded.events).toHaveLength(1);
      expect(recorded.events[0]).toMatchObject({ type: 'identity.agent-invitation-revoked', aggregateId: id, actor: { type: 'AGENT', id: 'admin-1' }, payload: { agentId: id, invitationId: `invitation-of-${id}`, reason } });
    });

    it.each([
      ['a link by hand', (id: string) => uses.link.execute({ actor: admin, agentId: id, provider: 'google', subject: `s-${id}` })],
      ['a deactivation', (id: string) => uses.deactivate.execute({ actor: admin, agentId: id })],
    ])('records nothing for %s when no invitation is live', async (_, change) => {
      const [none, expired] = [await registerAgent('Ada'), await registerAgent('Grace')];
      await invite(expired, new Date('2025-12-31T12:00:00.000Z'));
      expectOk(await change(none));
      expectOk(await change(expired));
      expect(recorded.events).toEqual([]);
    });

    it('is kept by a link that is refused: an identity another agent holds', async () => {
      const [ada, grace] = [await registerAgent('Ada'), await registerAgent('Grace')];
      expectOk(await uses.link.execute({ actor: admin, agentId: ada, provider: 'google', subject: 's-1' }));
      await invite(grace);
      expectErr(await uses.link.execute({ actor: admin, agentId: grace, provider: 'google', subject: 's-1' }), IdentityAlreadyLinkedError);
      expect(await live(grace)).toBe(true);
      expect(recorded.events).toEqual([]);
    });

    it('is kept by a deactivation that is refused: the last platform admin', async () => {
      const only = await registerAgent('Root');
      expectOk(await uses.setAdmin.execute({ actor: admin, agentId: only, tenantAdmin: true }));
      await invite(only);
      expectErr(await uses.deactivate.execute({ actor: admin, agentId: only }), LastTenantAdminError);
      expect(await live(only)).toBe(true);
    });

    it('is not revived by a reactivation', async () => {
      const id = await registerAgent();
      await invite(id);
      expectOk(await uses.deactivate.execute({ actor: admin, agentId: id }));
      expectOk(await uses.reactivate.execute({ actor: admin, agentId: id }));
      expect(await live(id)).toBe(false);
    });
  });

  it('GrantProductRole grants, then changes the role of an existing membership', async () => {
    const id = await registerAgent();
    expectOk(await uses.grant.execute({ actor: admin, agentId: id, productId: PRODUCT, role: 'AGENT' }));
    expectOk(await uses.grant.execute({ actor: admin, agentId: id, productId: PRODUCT, role: 'SUPERVISOR' }));
    expect(eventTypes()).toEqual(['identity.agent-registered', 'identity.product-role-granted', 'identity.product-role-changed']);
    expect((await agents.findById(id)).unwrap().toSnapshot().memberships).toEqual([{ productId: PRODUCT, role: 'SUPERVISOR' }]);
  });

  // A role is held in a product that exists (CreateApiKey asks the same of its product). The product id arrives as text in a path: any spelling of an id is that product,
  // and a value that is not an id never becomes a membership (the store keeps BSON UUIDs and would throw on it). The policy answers first, so only a platform admin can
  // find out which products exist.
  describe('the product of a role', () => {
    it('must exist: a product the products context does not know is refused with INVALID_AGENT_DATA naming the field, writing nothing', async () => {
      const id = await registerAgent();
      const before = agents.outbox.length;
      const refused = expectErr(await uses.grant.execute({ actor: admin, agentId: id, productId: '00000000-0000-7000-8000-0000000000bb', role: 'AGENT' }), InvalidAgentDataError);
      expect(refused.field).toBe('productId');
      expect(agents.outbox).toHaveLength(before);
      expect((await agents.findById(id)).unwrap().toSnapshot().memberships).toEqual([]);
    });

    it('is any spelling of the id of a product that exists, and the membership keeps the canonical one', async () => {
      products = new FakeProductExistence(['00000000-0000-7000-8000-0000000000ab']);
      uses = build(agents);
      const id = await registerAgent();
      expectOk(await uses.grant.execute({ actor: admin, agentId: id, productId: '00000000-0000-7000-8000-0000000000AB', role: 'AGENT' }));
      expect((await agents.findById(id)).unwrap().toSnapshot().memberships).toEqual([{ productId: '00000000-0000-7000-8000-0000000000ab', role: 'AGENT' }]);
    });

    it.each([['an e-mail address', 'ada@example.test'], ['a name', 'iBuilder'], ['an empty id', '']])('is never %s: it does not become a membership, nor is the products context asked', async (_, typed) => {
      const id = await registerAgent();
      const asked = vi.spyOn(products, 'exists');
      expect(expectErr(await uses.grant.execute({ actor: admin, agentId: id, productId: typed, role: 'AGENT' }), InvalidAgentDataError).field).toBe('productId');
      expect(asked).not.toHaveBeenCalled();
      expect((await agents.findById(id)).unwrap().toSnapshot().memberships).toEqual([]);
    });

    it('is not looked for before the policy: whoever may not administer is told so, and learns nothing about the products', async () => {
      const id = await registerAgent();
      const asked = vi.spyOn(products, 'exists');
      const nobody: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'ada', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] };
      expectErr(await uses.grant.execute({ actor: nobody, agentId: id, productId: '00000000-0000-7000-8000-0000000000bb', role: 'AGENT' }), InsufficientRoleError);
      expect(asked).not.toHaveBeenCalled();
    });

    // The same order as RevokeProductRole: the agent of the path is looked for before the product that is said about it.
    it('says the agent is not found before it judges the product, as revoking does', async () => {
      for (const product of ['00000000-0000-7000-8000-0000000000bb', 'ada@example.test']) {
        expectErr(await uses.grant.execute({ actor: admin, agentId: 'missing', productId: product, role: 'AGENT' }), AgentNotFoundError);
        expectErr(await uses.revoke.execute({ actor: admin, agentId: 'missing', productId: product }), AgentNotFoundError);
      }
    });

    it('revoking finds the membership by any spelling of the product, and a value that is not an id is "no such role", not repeated', async () => {
      const id = await registerAgent();
      expectOk(await uses.grant.execute({ actor: admin, agentId: id, productId: PRODUCT, role: 'AGENT' }));
      const refused = expectErr(await uses.revoke.execute({ actor: admin, agentId: id, productId: 'ada@example.test' }), MembershipNotFoundError);
      expect(refused.message).not.toContain('ada@example.test');
      expectOk(await uses.revoke.execute({ actor: admin, agentId: id, productId: PRODUCT.toUpperCase() }));
      expect((await agents.findById(id)).unwrap().toSnapshot().memberships).toEqual([]);
    });
  });

  it('RevokeProductRole revokes, and reports a missing membership', async () => {
    const id = await registerAgent();
    expectErr(await uses.revoke.execute({ actor: admin, agentId: id, productId: PRODUCT }), MembershipNotFoundError);
    await uses.grant.execute({ actor: admin, agentId: id, productId: PRODUCT, role: 'AGENT' });
    expectOk(await uses.revoke.execute({ actor: admin, agentId: id, productId: PRODUCT }));
    expect(eventTypes().at(-1)).toBe('identity.product-role-revoked');
  });

  // ADR-0170 §9: a role per application, granted apart by the organization's administrator.
  describe('the Dojo role of a product', () => {
    it('is granted, changed and revoked without touching the Desk role, each with its event', async () => {
      const id = await registerAgent();
      expectOk(await uses.grant.execute({ actor: admin, agentId: id, productId: PRODUCT, role: 'AGENT' }));
      expectOk(await uses.grantKnowledge.execute({ actor: admin, agentId: id, productId: PRODUCT.toUpperCase(), role: 'AUTHOR' }));
      expectOk(await uses.grantKnowledge.execute({ actor: admin, agentId: id, productId: PRODUCT, role: 'EDITOR' }));
      expect((await agents.findById(id)).unwrap().toSnapshot()).toMatchObject({ memberships: [{ productId: PRODUCT, role: 'AGENT' }], knowledgeMemberships: [{ productId: PRODUCT, role: 'EDITOR' }] });
      expectOk(await uses.revokeKnowledge.execute({ actor: admin, agentId: id, productId: PRODUCT }));
      expect((await agents.findById(id)).unwrap().toSnapshot()).toMatchObject({ memberships: [{ productId: PRODUCT, role: 'AGENT' }], knowledgeMemberships: [] });
      expect(eventTypes().slice(2)).toEqual(['identity.knowledge-role-granted', 'identity.knowledge-role-changed', 'identity.knowledge-role-revoked']);
    });

    it('needs a product that exists, an agent that exists and a role to take away, writing nothing otherwise', async () => {
      const id = await registerAgent();
      const before = agents.outbox.length;
      for (const productId of ['00000000-0000-7000-8000-0000000000bb', 'ada@example.test', '']) {
        expect(expectErr(await uses.grantKnowledge.execute({ actor: admin, agentId: id, productId, role: 'AUTHOR' }), InvalidAgentDataError).field).toBe('productId');
        expect(expectErr(await uses.revokeKnowledge.execute({ actor: admin, agentId: id, productId }), MembershipNotFoundError).message).not.toContain('ada@example.test');
      }
      expectErr(await uses.revokeKnowledge.execute({ actor: admin, agentId: id, productId: PRODUCT }), MembershipNotFoundError);
      expectErr(await uses.grantKnowledge.execute({ actor: admin, agentId: 'missing', productId: PRODUCT, role: 'AUTHOR' }), AgentNotFoundError);
      expectErr(await uses.revokeKnowledge.execute({ actor: admin, agentId: 'missing', productId: PRODUCT }), AgentNotFoundError);
      expect(agents.outbox).toHaveLength(before);
    });

    it('is the organization administrator\'s to give, never a PRODUCT_ADMIN\'s nor one\'s own', async () => {
      const id = await registerAgent('Root');
      const before = agents.outbox.length;
      const productAdmin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'pa', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] };
      const self: ActorRef = { ...(admin as Extract<ActorRef, { type: 'AGENT' }>), agentId: id };
      expectErr(await uses.grantKnowledge.execute({ actor: productAdmin, agentId: id, productId: PRODUCT, role: 'AUTHOR' }), InsufficientRoleError);
      expectErr(await uses.revokeKnowledge.execute({ actor: productAdmin, agentId: id, productId: PRODUCT }), InsufficientRoleError);
      expectErr(await uses.grantKnowledge.execute({ actor: self, agentId: id, productId: PRODUCT, role: 'EDITOR' }), SelfAdministrationNotAllowedError);
      expectErr(await uses.revokeKnowledge.execute({ actor: self, agentId: id, productId: PRODUCT }), SelfAdministrationNotAllowedError);
      expect(agents.outbox).toHaveLength(before);
    });
  });

  describe('SetPrivacyOfficer (ADR-0191 §2)', () => {
    const officer = async (id: string) => (await agents.findById(id)).unwrap().toSnapshot().privacyOfficer;

    it('grants and revokes the permission, idempotently, each change with its event stamped with the admin', async () => {
      const id = await registerAgent();
      for (const privacyOfficer of [true, true]) expectOk(await uses.setPrivacyOfficer.execute({ actor: admin, agentId: id.toUpperCase(), privacyOfficer }));
      expect(await officer(id)).toBe(true);
      for (const privacyOfficer of [false, false]) expectOk(await uses.setPrivacyOfficer.execute({ actor: admin, agentId: id, privacyOfficer }));
      expect(await officer(id)).toBe(false);
      expect(eventTypes().slice(1)).toEqual(['identity.privacy-officer-granted', 'identity.privacy-officer-revoked']);
      expect(agents.outbox[1]).toMatchObject({ aggregateId: id, actor: { type: 'AGENT', id: 'admin-1' } });
    });

    it('is the organization administrator\'s to give, never a PRODUCT_ADMIN\'s, a privacy officer\'s nor one\'s own, however the id is spelled', async () => {
      const id = await registerAgent('Root');
      const before = agents.outbox.length;
      const other: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'pa', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [], privacyOfficer: true };
      const self: ActorRef = { ...(admin as Extract<ActorRef, { type: 'AGENT' }>), agentId: id };
      for (const privacyOfficer of [true, false]) {
        expectErr(await uses.setPrivacyOfficer.execute({ actor: other, agentId: id, privacyOfficer }), InsufficientRoleError);
        expectErr(await uses.setPrivacyOfficer.execute({ actor: self, agentId: ` ${id.toUpperCase()} `, privacyOfficer }), SelfAdministrationNotAllowedError);
      }
      expect(agents.outbox).toHaveLength(before);
    });

    it('needs an agent that exists', async () => {
      const id = await registerAgent();
      expectErr(await uses.setPrivacyOfficer.execute({ actor: admin, agentId: 'ada@example.test', privacyOfficer: true }), AgentNotFoundError);
      expect(await officer(id)).toBe(false);
    });
  });

  describe('SetBulletinPublisher (ADR-0173 §9)', () => {
    const publisher = async (id: string) => (await agents.findById(id)).unwrap().toSnapshot().bulletinPublisher;

    it('grants and revokes the role, idempotently, each change with its event stamped with the admin', async () => {
      const id = await registerAgent();
      for (const bulletinPublisher of [true, true]) expectOk(await uses.setPublisher.execute({ actor: admin, agentId: id.toUpperCase(), bulletinPublisher }));
      expect(await publisher(id)).toBe(true);
      for (const bulletinPublisher of [false, false]) expectOk(await uses.setPublisher.execute({ actor: admin, agentId: id, bulletinPublisher }));
      expect(await publisher(id)).toBe(false);
      expect(eventTypes().slice(1)).toEqual(['identity.bulletin-publisher-granted', 'identity.bulletin-publisher-revoked']);
      expect(agents.outbox[1]).toMatchObject({ aggregateId: id, actor: { type: 'AGENT', id: 'admin-1' } });
    });

    it('is the organization administrator\'s to give, never a PRODUCT_ADMIN\'s nor one\'s own, however the id is spelled', async () => {
      const id = await registerAgent('Root');
      const before = agents.outbox.length;
      const productAdmin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'pa', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] };
      const self: ActorRef = { ...(admin as Extract<ActorRef, { type: 'AGENT' }>), agentId: id };
      for (const bulletinPublisher of [true, false]) {
        expectErr(await uses.setPublisher.execute({ actor: productAdmin, agentId: id, bulletinPublisher }), InsufficientRoleError);
        expectErr(await uses.setPublisher.execute({ actor: self, agentId: ` ${id.toUpperCase()} `, bulletinPublisher }), SelfAdministrationNotAllowedError);
      }
      expect(agents.outbox).toHaveLength(before);
    });

    it('needs an agent that exists', async () => {
      const id = await registerAgent();
      expectErr(await uses.setPublisher.execute({ actor: admin, agentId: 'ada@example.test', bulletinPublisher: true }), AgentNotFoundError);
      expect(await publisher(id)).toBe(false);
    });
  });

  it('SetTenantAdmin grants and revokes the mark', async () => {
    const id = await registerAgent();
    expectOk(await uses.setAdmin.execute({ actor: admin, agentId: id, tenantAdmin: true }));
    expect(await agents.countActiveTenantAdmins()).toBe(1);
    expectOk(await uses.setAdmin.execute({ actor: admin, agentId: id, tenantAdmin: true })); // idempotent
    expect(await agents.countActiveTenantAdmins()).toBe(1);
  });

  describe('the last platform admin is protected (ADR-0026)', () => {
    const adminAgent = async (name: string) => {
      const id = await registerAgent(name);
      expectOk(await uses.setAdmin.execute({ actor: admin, agentId: id, tenantAdmin: true }));
      return id;
    };

    it('rejects revoking the mark from the last active platform admin, writing nothing', async () => {
      const only = await adminAgent('Root');
      const before = agents.outbox.length;
      expectErr(await uses.setAdmin.execute({ actor: admin, agentId: only, tenantAdmin: false }), LastTenantAdminError);
      expect(agents.outbox).toHaveLength(before);
      expect(await agents.countActiveTenantAdmins()).toBe(1);
    });

    // ADR-0046 §11, agent side (F23): nobody can lock the organization out by changing its admins either.
    describe('the sign-in of the remaining admins', () => {
      const systemContexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()); // one sequence: two providers never share an id
      const system = () => systemContexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      const provider = async (slug: string, enabled = true): Promise<void> => {
        const created = expectOk(AgentIdentityProvider.create({ slug, displayName: slug, issuer: `https://${slug}.example.com`, jwksUri: `https://${slug}.example.com/jwks`, ssoUrl: `https://${slug}.example.com/sso` }, system()));
        if (!enabled) expectOk(created.disable(system()));
        expectOk(await providers.save(created));
      };
      const signingInAdmin = async (name: string, slugs: readonly string[]): Promise<string> => {
        const id = await adminAgent(name);
        for (const slug of slugs) expectOk(await uses.link.execute({ actor: admin, agentId: id, provider: slug, subject: `${name}@${slug}` }));
        return id;
      };

      it.each([
        ['deactivating', (id: string) => uses.deactivate.execute({ actor: admin, agentId: id })],
        ['taking the mark from', (id: string) => uses.setAdmin.execute({ actor: admin, agentId: id, tenantAdmin: false })],
      ])('refuses %s the only active admin who can sign in through an enabled provider, writing nothing', async (_, change) => {
        await provider('acme-sso');
        await provider('old-sso', false);
        const way = await signingInAdmin('Root', ['acme-sso']);
        await signingInAdmin('Stranded', ['old-sso']); // another admin, but only through a disabled provider
        await adminAgent('Nowhere'); // another admin with no identity at all
        const before = agents.outbox.length;
        expectErr(await change(way), LastSigningInTenantAdminError);
        expect(agents.outbox).toHaveLength(before);
        expect((await agents.findById(way)).unwrap().toSnapshot()).toMatchObject({ active: true, tenantAdmin: true });
      });

      // No route unlinks an identity yet; the guard is ready for it: what the admin keeps is what counts.
      it('refuses unlinking the last enabled way in of the only admin who can sign in, and lets an identity go while another enabled one remains', async () => {
        await provider('acme-sso');
        await provider('google');
        const root = await signingInAdmin('Root', ['acme-sso', 'google']);
        const agent = (await agents.findById(root)).unwrap();
        const [acme, google] = agent.toSnapshot().identities;
        expectOk(await ensureAdminsCanStillSignIn(agents, providers, agent, [google as LinkedIdentity]));
        expectErr(await ensureAdminsCanStillSignIn(agents, providers, agent, []), LastSigningInTenantAdminError);
        expect(acme?.provider).toBe('acme-sso');
      });

      it('lets it go when another active admin can still sign in through an enabled provider', async () => {
        await provider('acme-sso');
        await provider('google');
        const first = await signingInAdmin('One', ['acme-sso']);
        await signingInAdmin('Two', ['google']);
        expectOk(await uses.deactivate.execute({ actor: admin, agentId: first }));
      });

      it('never blocks a change that takes no way in away: an admin who cannot sign in through an enabled provider', async () => {
        await provider('acme-sso');
        await provider('old-sso', false);
        await signingInAdmin('Root', ['acme-sso']);
        const stranded = await signingInAdmin('Stranded', ['old-sso']);
        const nowhere = await adminAgent('Nowhere');
        expectOk(await uses.setAdmin.execute({ actor: admin, agentId: stranded, tenantAdmin: false }));
        expectOk(await uses.deactivate.execute({ actor: admin, agentId: nowhere }));
      });
    });

    it('rejects deactivating the last active platform admin, writing nothing', async () => {
      const only = await adminAgent('Root');
      const before = agents.outbox.length;
      expectErr(await uses.deactivate.execute({ actor: admin, agentId: only }), LastTenantAdminError);
      expect(agents.outbox).toHaveLength(before);
      expect((await agents.findById(only)).unwrap().toSnapshot().active).toBe(true);
    });

    it('allows both while another active platform admin remains', async () => {
      const [first, second, third] = [await adminAgent('One'), await adminAgent('Two'), await adminAgent('Three')];
      expectOk(await uses.setAdmin.execute({ actor: admin, agentId: first, tenantAdmin: false }));
      expectOk(await uses.deactivate.execute({ actor: admin, agentId: second }));
      expect(await agents.countActiveTenantAdmins()).toBe(1);
      expectErr(await uses.deactivate.execute({ actor: admin, agentId: third }), LastTenantAdminError);
    });

    it('does not count an inactive admin: the one that remains active is the last', async () => {
      const [first, second] = [await adminAgent('One'), await adminAgent('Two')];
      expectOk(await uses.deactivate.execute({ actor: admin, agentId: first }));
      expectErr(await uses.setAdmin.execute({ actor: admin, agentId: second, tenantAdmin: false }), LastTenantAdminError);
    });

    it('lets an already inactive admin lose the mark or be deactivated again (it changes nothing active)', async () => {
      const [first] = [await adminAgent('One'), await adminAgent('Two')];
      expectOk(await uses.deactivate.execute({ actor: admin, agentId: first }));
      expectOk(await uses.setAdmin.execute({ actor: admin, agentId: first, tenantAdmin: false }));
      expectOk(await uses.deactivate.execute({ actor: admin, agentId: first }));
    });

    it('does not restrict agents that are not platform admins', async () => {
      await adminAgent('Root');
      const plain = await registerAgent('Plain');
      expectOk(await uses.deactivate.execute({ actor: admin, agentId: plain }));
      expectOk(await uses.setAdmin.execute({ actor: admin, agentId: plain, tenantAdmin: false }));
    });
  });

  it('DeactivateAgent cuts the agent off from the identity query', async () => {
    const id = await registerAgent();
    await uses.link.execute({ actor: admin, agentId: id, provider: 'google', subject: 's-1' });
    expectOk(await uses.deactivate.execute({ actor: admin, agentId: id }));
    expect((await agents.findActive('google', 's-1')).isNone()).toBe(true);
  });

  // ADR-0040: offboarding cuts the panel's refresh too. The sessions are revoked in the same unit of work as the deactivation, each with its own event.
  it('DeactivateAgent revokes every open session of the agent, and only that agent\'s, with one event each', async () => {
    const id = await registerAgent('Ada');
    const other = await registerAgent('Grace');
    const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const open = async (agentId: string, n: number) => expectOk(await sessions.save(expectOk(AgentSession.open({ agentId, provider: 'google', subject: `s-${n}`, tokenHash: n.toString(16).padStart(64, '0') }, { maxSeconds: 36_000, idleSeconds: 7_200 }, ctx))));
    await open(id, 1);
    await open(id, 2);
    await open(other, 3);
    sessions.outbox.length = 0;
    expectOk(await uses.deactivate.execute({ actor: admin, agentId: id }));
    expect(sessions.snapshots().filter((s) => s.agentId === id).map((s) => s.revokedReason)).toEqual(['AGENT_DEACTIVATED', 'AGENT_DEACTIVATED']);
    expect(sessions.snapshots().find((s) => s.agentId === other)?.revokedAt).toBeNull();
    expect(sessions.outbox.map((e) => e.type)).toEqual(['identity.agent-session-revoked', 'identity.agent-session-revoked']);
    expect(sessions.outbox[0]).toMatchObject({ actor: { type: 'AGENT', id: 'admin-1' }, payload: { agentId: id, reason: 'AGENT_DEACTIVATED' } });
  });

  it('DeactivateAgent leaves the sessions alone when it is refused', async () => {
    const id = await registerAgent('Ada');
    const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    expectOk(await sessions.save(expectOk(AgentSession.open({ agentId: id, provider: 'google', subject: 's-1', tokenHash: 'a'.repeat(64) }, { maxSeconds: 36_000, idleSeconds: 7_200 }, ctx))));
    expectErr(await uses.deactivate.execute({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: id, tenantAdmin: false, memberships: [], teamIds: [] }, agentId: id }), InsufficientRoleError);
    expect(sessions.snapshots()[0]?.revokedAt).toBeNull();
  });

  // Product-owner decision (2026-10-16): the admin who deactivates also reactivates. Access comes back through the identities still linked; the revoked sessions do not.
  describe('ReactivateAgent', () => {
    it('reactivates a deactivated agent: found again by its identity, audited with the acting admin', async () => {
      const id = await registerAgent();
      await uses.link.execute({ actor: admin, agentId: id, provider: 'google', subject: 's-1' });
      expectOk(await uses.deactivate.execute({ actor: admin, agentId: id }));
      agents.outbox.length = 0;
      expectOk(await uses.reactivate.execute({ actor: admin, agentId: id.toUpperCase() }));
      expect((await agents.findActive('google', 's-1')).unwrap().agentId).toBe(id);
      expect(agents.outbox.map((e) => [e.type, e.payload, e.actor])).toEqual([['identity.agent-reactivated', { agentId: id }, { type: 'AGENT', id: 'admin-1' }]]);
    });

    // R3-001: an identity is never handed to another agent while its holder is deactivated, so reactivating never leaves two active agents behind one identity.
    it('keeps the identity of a deactivated agent from any other agent, so reactivating it never meets a second holder', async () => {
      const ada = await registerAgent('Ada');
      const grace = await registerAgent('Grace');
      expectOk(await uses.link.execute({ actor: admin, agentId: ada, provider: 'google', subject: 's-1' }));
      expectOk(await uses.deactivate.execute({ actor: admin, agentId: ada }));
      expectErr(await uses.link.execute({ actor: admin, agentId: grace, provider: 'google', subject: 's-1' }), IdentityAlreadyLinkedError);
      expectOk(await uses.reactivate.execute({ actor: admin, agentId: ada }));
      expect((await agents.findActive('google', 's-1')).unwrap().agentId).toBe(ada);
      expect(agents.snapshots().filter((a) => a.active && a.identities.some((i) => i.provider === 'google' && i.subject === 's-1')).map((a) => a.id)).toEqual([ada]);
    });

    it('is idempotent: an active agent writes nothing', async () => {
      const id = await registerAgent();
      agents.outbox.length = 0;
      expectOk(await uses.reactivate.execute({ actor: admin, agentId: id }));
      expect(agents.outbox).toEqual([]);
    });

    it('does not reopen the sessions the deactivation revoked: the agent signs in again', async () => {
      const id = await registerAgent();
      const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      expectOk(await sessions.save(expectOk(AgentSession.open({ agentId: id, provider: 'google', subject: 's-1', tokenHash: 'b'.repeat(64) }, { maxSeconds: 36_000, idleSeconds: 7_200 }, ctx))));
      expectOk(await uses.deactivate.execute({ actor: admin, agentId: id }));
      expectOk(await uses.reactivate.execute({ actor: admin, agentId: id }));
      expect(sessions.snapshots().map((s) => s.revokedReason)).toEqual(['AGENT_DEACTIVATED']);
    });

    it('answers AGENT_NOT_FOUND for an agent that does not exist or is not an id', async () => {
      expectErr(await uses.reactivate.execute({ actor: admin, agentId: '00000000-0000-7000-8000-0000000000ee' }), AgentNotFoundError);
      expectErr(await uses.reactivate.execute({ actor: admin, agentId: 'ada@example.test' }), AgentNotFoundError);
    });
  });

  // The id of the agent a platform admin acts on arrives as text in a path. UUID text is case insensitive, and a value that is not an id must never reach a store whose
  // ids are BSON UUIDs (it would throw: a 500 for a typing mistake). Like `loadCompany` and `loadContact`, the load helper is where that is decided.
  describe('the id of the agent is the caller\'s text', () => {
    const store = async (): Promise<void> => {
      expectOk(await agents.save(Agent.fromSnapshot({ id: LETTERS, version: 0, displayName: 'Ada', email: null, active: true, tenantAdmin: false, identities: [], memberships: [] })));
      // Another active platform admin, so that the mark and the activity of the agent above can change (the last one is protected, ADR-0026).
      expectOk(await agents.save(Agent.fromSnapshot({ id: '00000000-0000-7000-8000-00000000abce', version: 0, displayName: 'Root', email: null, active: true, tenantAdmin: true, identities: [], memberships: [] })));
      agents.outbox.length = 0;
    };

    it('finds the agent by any spelling of its id, in every use case that loads one', async () => {
      await store();
      const upper = LETTERS.toUpperCase();
      expectOk(await uses.link.execute({ actor: admin, agentId: upper, provider: 'google', subject: 's-1' }));
      expectOk(await uses.grant.execute({ actor: admin, agentId: upper, productId: PRODUCT, role: 'AGENT' }));
      expectOk(await uses.revoke.execute({ actor: admin, agentId: upper, productId: PRODUCT }));
      expectOk(await uses.setAdmin.execute({ actor: admin, agentId: upper, tenantAdmin: true }));
      expectOk(await uses.setAdmin.execute({ actor: admin, agentId: upper, tenantAdmin: false }));
      expectOk(await uses.deactivate.execute({ actor: admin, agentId: upper }));
      expect((await agents.findById(LETTERS)).unwrap().toSnapshot()).toMatchObject({ active: false, tenantAdmin: false, identities: [{ provider: 'google', subject: 's-1' }] });
    });

    it.each([['an e-mail address', 'ada@example.test'], ['a name', 'Ada Lovelace'], ['an empty id', ''], ['a number', '42']])('answers "not found" for %s without asking the store, and does not repeat it', async (_, typed) => {
      const find = vi.spyOn(agents, 'findById');
      const refused = expectErr(await uses.link.execute({ actor: admin, agentId: typed, provider: 'google', subject: 's-1' }), AgentNotFoundError);
      expect(find).not.toHaveBeenCalled();
      expect(refused.message).not.toContain(typed === '' ? 'never-empty' : typed);
      expect(agents.outbox).toEqual([]);
    });
  });

  describe('authorization (the policy runs in the use case, before anything is loaded or written)', () => {
    const supervisor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'sup', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] };

    it('refuses every administration to a non platform admin and writes nothing', async () => {
      const id = await registerAgent();
      const before = agents.outbox.length;
      expectErr(await uses.register.execute({ actor: supervisor, displayName: 'X' }), InsufficientRoleError);
      expectErr(await uses.link.execute({ actor: supervisor, agentId: id, provider: 'google', subject: 's' }), InsufficientRoleError);
      expectErr(await uses.grant.execute({ actor: supervisor, agentId: id, productId: PRODUCT, role: 'AGENT' }), InsufficientRoleError);
      expectErr(await uses.revoke.execute({ actor: supervisor, agentId: id, productId: PRODUCT }), InsufficientRoleError);
      expectErr(await uses.setAdmin.execute({ actor: supervisor, agentId: id, tenantAdmin: true }), InsufficientRoleError);
      expectErr(await uses.deactivate.execute({ actor: supervisor, agentId: id }), InsufficientRoleError);
      expectErr(await uses.reactivate.execute({ actor: supervisor, agentId: id }), InsufficientRoleError);
      expect(agents.outbox).toHaveLength(before);
    });

    it('bans self-grants, self-revocation, self platform admin changes and self-deactivation', async () => {
      const self = await registerAgent('Root');
      const actor: ActorRef = { ...(admin as Extract<ActorRef, { type: 'AGENT' }>), agentId: self };
      const before = agents.outbox.length;
      expectErr(await uses.grant.execute({ actor, agentId: self, productId: PRODUCT, role: 'PRODUCT_ADMIN' }), SelfAdministrationNotAllowedError);
      expectErr(await uses.revoke.execute({ actor, agentId: self, productId: PRODUCT }), SelfAdministrationNotAllowedError);
      expectErr(await uses.setAdmin.execute({ actor, agentId: self, tenantAdmin: false }), SelfAdministrationNotAllowedError);
      expectErr(await uses.deactivate.execute({ actor, agentId: self }), SelfAdministrationNotAllowedError);
      expectErr(await uses.reactivate.execute({ actor, agentId: self }), SelfAdministrationNotAllowedError);
      expect(agents.outbox).toHaveLength(before);
    });
  });
});
