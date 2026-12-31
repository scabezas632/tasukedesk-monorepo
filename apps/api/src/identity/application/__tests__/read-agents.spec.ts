import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentReader } from '../../../../test/in-memory/in-memory-agent.reader.js';
import { InMemoryAgentInvitationStore } from '../../../../test/in-memory/in-memory-agent-invitation.store.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { encodeIdCursor } from '../../../shared/application/page-query.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Agent } from '../../domain/agent.js';
import { AgentNotFoundError, InsufficientRoleError, InvalidListQueryError } from '../../domain/identity.errors.js';
import { AgentAdministrationPolicy } from '../agent-administration.policy.js';
import { GetAgent } from '../get-agent.js';
import { ListAgents } from '../list-agents.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const SECRET_EMAIL = 'ada.canary@example.test';

describe('reading the agents: ListAgents and GetAgent (ADR-0017: platform administration)', () => {
  let repository: InMemoryAgentRepository;
  let reader: InMemoryAgentReader;
  let list: ListAgents;
  let get: GetAgent;
  let ctx: ReturnType<DefaultDomainContextFactory['create']>;
  let invitations: InMemoryAgentInvitationStore;
  let clock: FakeClock;

  beforeEach(() => {
    repository = new InMemoryAgentRepository();
    reader = new InMemoryAgentReader(repository);
    invitations = new InMemoryAgentInvitationStore();
    clock = new FakeClock();
    list = new ListAgents(reader, new AgentAdministrationPolicy(), invitations, clock);
    get = new GetAgent(reader, new AgentAdministrationPolicy(), invitations, clock);
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  });
  const seed = async (name: string, productId?: string): Promise<string> => {
    const agent = expectOk(Agent.register({ displayName: name, email: SECRET_EMAIL }, ctx));
    expectOk(agent.linkIdentity({ provider: 'google', subject: `subject-of-${name}` }, ctx));
    if (productId !== undefined) expectOk(agent.grantProductRole(productId, 'AGENT', ctx));
    expectOk(await repository.save(agent));
    return agent.id;
  };

  describe('who may', () => {
    it.each<[string, ActorRef]>([
      ['an AGENT', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] }],
      ['a SUPERVISOR', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }], teamIds: [] }],
      ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'c', productId: PRODUCT, companyScope: false }],
      ['a service, whatever its scopes', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: 'k', scopes: ['tickets:create', 'tickets:read', 'analytics:read'] }],
      ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }],
    ])('refuses %s, before the store is asked', async (_, actor) => {
      const id = await seed('Ada', PRODUCT);
      const asked = [vi.spyOn(reader, 'page'), vi.spyOn(reader, 'findById')];
      expect(expectErr(await list.execute({ actor, productId: PRODUCT }), InsufficientRoleError).required).toBe('PRODUCT_ADMIN');
      expect(expectErr(await get.execute({ actor, agentId: id }), InsufficientRoleError).required).toBe('PRODUCT_ADMIN');
      for (const spy of asked) expect(spy).not.toHaveBeenCalled(); // so "not found" is no oracle for outsiders
    });

    it('lets a platform admin read, even without a membership anywhere, and even themselves', async () => {
      const id = await seed('Ada');
      expectOk(await list.execute({ actor: admin }));
      expectOk(await get.execute({ actor: { ...admin, agentId: id }, agentId: id }));
    });
  });

  // ADR-0036: a PRODUCT_ADMIN reads the agents that hold a role in a product they administer, and nothing else of the platform.
  describe('a PRODUCT_ADMIN', () => {
    const productAdmin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'pa', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] };
    const seedBoth = async (): Promise<string> => {
      const agent = expectOk(Agent.register({ displayName: 'Both' }, ctx));
      expectOk(agent.grantProductRole(PRODUCT, 'AGENT', ctx));
      expectOk(agent.grantProductRole(OTHER_PRODUCT, 'SUPERVISOR', ctx));
      expectOk(await repository.save(agent));
      return agent.id;
    };

    it('must say which product to list: without a productId there is no scope (422 naming productId)', async () => {
      await seed('Ada', PRODUCT);
      const asked = vi.spyOn(reader, 'page');
      expect(expectErr(await list.execute({ actor: productAdmin }), InvalidListQueryError).field).toBe('productId');
      expect(asked).not.toHaveBeenCalled();
    });

    it('lists the agents of their product, the id spelled however the caller did, and sees only the roles in their product', async () => {
      const ada = await seed('Ada', PRODUCT);
      await seed('Bob', OTHER_PRODUCT);
      const both = await seedBoth();
      const page = expectOk(await list.execute({ actor: productAdmin, productId: PRODUCT.toUpperCase() }));
      expect(page.items.map((row) => row.id)).toEqual([both, ada]);
      expect(page.items[0]?.memberships).toEqual([{ productId: PRODUCT, role: 'AGENT' }]); // the role in the other product is another tenant's
    });

    it('is refused a product they do not administer (403), whether or not it exists, before the store is asked', async () => {
      const asked = vi.spyOn(reader, 'page');
      for (const productId of [OTHER_PRODUCT, '00000000-0000-7000-8000-0000000000cc']) {
        expect(expectErr(await list.execute({ actor: productAdmin, productId }), InsufficientRoleError).required).toBe('PRODUCT_ADMIN');
      }
      expect(asked).not.toHaveBeenCalled();
    });

    it('reads an agent that holds a role in their product, seeing only the roles there', async () => {
      const both = await seedBoth();
      expect(expectOk(await get.execute({ actor: productAdmin, agentId: both })).memberships).toEqual([{ productId: PRODUCT, role: 'AGENT' }]);
    });

    it.each(['an agent of another product', 'an agent with no role anywhere'])('does not find %s: 404, the same as an agent that does not exist', async (kind) => {
      const id = kind === 'an agent of another product' ? await seed('Bob', OTHER_PRODUCT) : await seed('Nobody');
      expectErr(await get.execute({ actor: productAdmin, agentId: id }), AgentNotFoundError);
      expectErr(await get.execute({ actor: productAdmin, agentId: '00000000-0000-7000-8000-0000000000ff' }), AgentNotFoundError);
    });
  });

  // ADR-0173 §9: Shirase is an application of the organization, so it takes no product.
  describe('the people of Shirase (application BULLETINS)', () => {
    const publisher = async (name: string): Promise<string> => {
      const agent = expectOk(Agent.register({ displayName: name }, ctx));
      expectOk(agent.grantBulletinPublisher(ctx));
      expectOk(await repository.save(agent));
      return agent.id;
    };

    it('are who holds the role and the administrators of the organization, listed or searched', async () => {
      const ada = await publisher('Ada');
      await seed('Desk', PRODUCT);
      const root = expectOk(Agent.register({ displayName: 'Root', tenantAdmin: true }, ctx));
      expectOk(await repository.save(root));
      for (const query of [{}, { search: {} }]) {
        const page = expectOk(await list.execute({ actor: admin, application: 'BULLETINS', ...query }));
        expect(page.items.map((row) => [row.id, row.bulletinPublisher])).toEqual([[root.id, false], [ada, true]]);
      }
      const named = expectOk(await list.execute({ actor: admin, application: 'BULLETINS', search: { q: 'ad' } }));
      expect(named.items.map((row) => row.id)).toEqual([ada]);
    });

    it('take no product: 422, listed or searched, before the store is asked', async () => {
      const asked = vi.spyOn(reader, 'page');
      for (const query of [{}, { search: {} }]) {
        expect(expectErr(await list.execute({ actor: admin, application: 'BULLETINS', productId: PRODUCT, ...query }), InvalidListQueryError).field).toBe('productId');
      }
      expect(asked).not.toHaveBeenCalled();
    });

    it('are not for a PRODUCT_ADMIN, who must name a product; the mark of an agent they read is answered as the administrator\'s is', async () => {
      const productAdmin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'pa', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] };
      expect(expectErr(await list.execute({ actor: productAdmin, application: 'BULLETINS' }), InvalidListQueryError).field).toBe('productId');
      expect(expectErr(await list.execute({ actor: productAdmin, application: 'BULLETINS', productId: PRODUCT }), InvalidListQueryError).field).toBe('productId');
      const agent = expectOk(Agent.register({ displayName: 'Ada' }, ctx));
      expectOk(agent.grantProductRole(PRODUCT, 'AGENT', ctx));
      expectOk(agent.grantBulletinPublisher(ctx));
      expectOk(await repository.save(agent));
      expect(expectOk(await get.execute({ actor: productAdmin, agentId: agent.id })).bulletinPublisher).toBe(true);
    });
  });

  describe('ListAgents', () => {
    it('answers the agents newest first, a page at a time, with a cursor to the rest and none after the last page', async () => {
      const [a, b, c] = [await seed('A'), await seed('B'), await seed('C')];
      const first = expectOk(await list.execute({ actor: admin, limit: 2 }));
      expect(first.items.map((row) => row.id)).toEqual([c, b]);
      expect(first.nextCursor).toBe(encodeIdCursor(b));
      const last = expectOk(await list.execute({ actor: admin, limit: 2, cursor: first.nextCursor as string }));
      expect(last.items.map((row) => row.id)).toEqual([a]);
      expect(last.nextCursor).toBeNull();
    });

    it('is 25 a page by default, and asks the store for one more than it shows, to know whether there is a next page', async () => {
      for (let i = 0; i < 26; i += 1) await seed(`Agent ${i}`);
      const page = vi.spyOn(reader, 'page');
      const first = expectOk(await list.execute({ actor: admin }));
      expect([first.items.length, first.nextCursor === null]).toEqual([25, false]);
      expect(page.mock.calls[0]?.[0]).toMatchObject({ limit: 26 });
    });

    it('narrows to the agents with a role in a product, the id spelled however the caller did', async () => {
      await seed('Nobody');
      const a = await seed('A', PRODUCT);
      await seed('B', OTHER_PRODUCT);
      expect(expectOk(await list.execute({ actor: admin, productId: PRODUCT.toUpperCase() })).items.map((row) => row.id)).toEqual([a]);
    });

    it.each<[string, { limit?: number; cursor?: string; productId?: string }, string]>([
      ['a limit of zero', { limit: 0 }, 'limit'],
      ['a limit over 100', { limit: 101 }, 'limit'],
      ['a cursor the API did not make', { cursor: 'bm90IGEgY3Vyc29y' }, 'cursor'],
      ['a product that is not an id', { productId: 'ada@example.test' }, 'productId'],
    ])('refuses %s with an error that names the field and not the value', async (_, query, field) => {
      const refused = expectErr(await list.execute({ actor: admin, ...query }), InvalidListQueryError);
      expect(refused.field).toBe(field);
      expect(refused.message).not.toContain('ada@example.test');
    });

    it('says nothing personal: no e-mail, no subject at a provider', async () => {
      await seed('Ada Lovelace', PRODUCT);
      const text = JSON.stringify(expectOk(await list.execute({ actor: admin })));
      expect(text).toContain('Ada Lovelace');
      expect(text).not.toMatch(new RegExp(`${SECRET_EMAIL}|subject-of-Ada`));
    });
  });

  // ADR-0069 §11: the agent read says whether a live invitation waits and when it expires, never its value or digest.
  describe('the live invitation of an agent', () => {
    const invite = async (agentId: string, expiresAt: Date): Promise<void> => {
      expectOk(await invitations.issue({ digest: `digest-of-${agentId}`, id: `invitation-of-${agentId}`, agentId, providerId: 'p', issuedBy: admin.type === 'AGENT' ? admin.agentId : '', createdAt: clock.now(), expiresAt }));
    };

    it('is read with each agent, and only while it is live', async () => {
      const [ada, grace, bob] = [await seed('Ada', PRODUCT), await seed('Grace', PRODUCT), await seed('Bob', PRODUCT)];
      const later = new Date(clock.now().getTime() + 3_600_000);
      await invite(ada, later);
      await invite(grace, new Date(clock.now().getTime() + 1000));
      clock.advance({ seconds: 1 });
      const page = expectOk(await list.execute({ actor: admin }));
      expect(Object.fromEntries(page.items.map((row) => [row.id, row.invitation]))).toEqual({ [ada]: { expiresAt: later }, [grace]: null, [bob]: null });
      expect(expectOk(await get.execute({ actor: admin, agentId: ada })).invitation).toEqual({ expiresAt: later });
      expect(expectOk(await get.execute({ actor: admin, agentId: bob })).invitation).toBeNull();
      expect(JSON.stringify(page)).not.toMatch(/digest-of|invitation-of/);
    });

    it('asks the store once per page, for the agents of that page', async () => {
      const [ada, grace] = [await seed('Ada', PRODUCT), await seed('Grace', PRODUCT)];
      const asked = vi.spyOn(invitations, 'expiriesOf');
      expectOk(await list.execute({ actor: admin }));
      expect(asked).toHaveBeenCalledTimes(1);
      expect([...(asked.mock.calls[0]?.[0] ?? [])].sort()).toEqual([ada, grace].sort());
    });
  });

  describe('GetAgent', () => {
    it('answers the agent, found by any spelling of its id', async () => {
      const id = await seed('Ada', PRODUCT);
      const row = expectOk(await get.execute({ actor: admin, agentId: id.toUpperCase() }));
      expect(row).toEqual({ id, displayName: 'Ada', active: true, tenantAdmin: false, bulletinPublisher: false, privacyOfficer: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], knowledgeMemberships: [], identities: [{ provider: 'google' }], avatar: null, invitation: null });
    });

    it.each([['an agent that does not exist', '00000000-0000-7000-8000-0000000000ff'], ['text that is not an id', 'ada@example.test']])('does not find %s, and does not repeat what was typed', async (_, typed) => {
      const refused = expectErr(await get.execute({ actor: admin, agentId: typed }), AgentNotFoundError);
      expect(refused.message).not.toContain('ada@example.test');
    });
  });

  // `POST /v1/agents/search`: the filters are each on their own and a text finds by name. The same policy decides.
  describe('a search', () => {
    const seedKnowledge = async (name: string): Promise<string> => {
      const agent = expectOk(Agent.register({ displayName: name }, ctx));
      expectOk(agent.grantKnowledgeRole(OTHER_PRODUCT, 'AUTHOR', ctx));
      expectOk(await repository.save(agent));
      return agent.id;
    };
    const found = async (query: Omit<Parameters<ListAgents['execute']>[0], 'actor'>, actor: ActorRef = admin): Promise<string[]> => expectOk(await list.execute({ actor, ...query })).items.map((row) => row.id);

    it('takes each filter on its own, any application and any product, and finds by name', async () => {
      const desk = await seed('Ana García', PRODUCT);
      const writer = await seedKnowledge('Bruno Soto');
      const nobody = await seed('Ana Rojas');
      expect(await found({ search: {} })).toEqual([nobody, writer, desk]);
      expect(await found({ search: {}, application: 'DESK' })).toEqual([desk]);
      expect(await found({ search: {}, application: 'KNOWLEDGE' })).toEqual([writer]);
      expect(await found({ search: {}, productId: OTHER_PRODUCT })).toEqual([writer]);
      expect(await found({ search: { q: 'GARCIA an' } })).toEqual([desk]);
      expect(await found({ search: { q: 'ana' }, application: 'DESK' })).toEqual([desk]);
      expect(await found({ search: { q: '...' } })).toEqual([]);
    });

    it('leaves the listing as it was: an application without a product narrows nothing and a product alone is Desk', async () => {
      const desk = await seed('Ana', PRODUCT);
      const writer = await seedKnowledge('Bruno');
      expect(await found({ application: 'KNOWLEDGE' })).toEqual([writer, desk]);
      expect(await found({ productId: OTHER_PRODUCT })).toEqual([]);
    });

    it('is a PRODUCT_ADMIN\'s only for a product they administer, cut to it, and refused before the store is asked', async () => {
      const productAdmin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'pa', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] };
      const desk = await seed('Ana', PRODUCT);
      const asked = vi.spyOn(reader, 'page');
      expect(expectErr(await list.execute({ actor: productAdmin, search: { q: 'ana' } }), InvalidListQueryError).field).toBe('productId');
      expect(expectErr(await list.execute({ actor: productAdmin, search: { q: 'ana' }, productId: OTHER_PRODUCT }), InsufficientRoleError).required).toBe('PRODUCT_ADMIN');
      expectErr(await list.execute({ actor: { ...productAdmin, memberships: [{ productId: PRODUCT, role: 'AGENT' }] }, search: { q: 'ana' } }), InsufficientRoleError);
      expect(asked).not.toHaveBeenCalled();
      expect(await found({ search: { q: 'ana' }, productId: PRODUCT }, productAdmin)).toEqual([desk]);
    });
  });
});
