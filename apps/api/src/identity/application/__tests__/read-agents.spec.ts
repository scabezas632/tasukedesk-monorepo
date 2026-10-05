import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentReader } from '../../../../test/in-memory/in-memory-agent.reader.js';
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

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const admin: ActorRef = { type: 'AGENT', agentId: '00000000-0000-7000-8000-00000000ad01', platformAdmin: true, memberships: [], teamIds: [] };
const SECRET_EMAIL = 'ada.canary@example.test';

describe('reading the agents: ListAgents and GetAgent (ADR-0017: platform administration)', () => {
  let repository: InMemoryAgentRepository;
  let reader: InMemoryAgentReader;
  let list: ListAgents;
  let get: GetAgent;
  let ctx: ReturnType<DefaultDomainContextFactory['create']>;

  beforeEach(() => {
    repository = new InMemoryAgentRepository();
    reader = new InMemoryAgentReader(repository);
    list = new ListAgents(reader, new AgentAdministrationPolicy());
    get = new GetAgent(reader, new AgentAdministrationPolicy());
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', reason: 'test' } });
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
      ['an AGENT', { type: 'AGENT', agentId: 'a', platformAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] }],
      ['a SUPERVISOR', { type: 'AGENT', agentId: 'a', platformAdmin: false, memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }], teamIds: [] }],
      ['a PRODUCT_ADMIN of the product', { type: 'AGENT', agentId: 'a', platformAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] }],
      ['a customer', { type: 'CONTACT', contactId: 'c', productId: PRODUCT, companyScope: false }],
      ['a service, whatever its scopes', { type: 'SERVICE', productId: PRODUCT, apiKeyId: 'k', scopes: ['tickets:create', 'tickets:read', 'analytics:read'] }],
      ['the system', { type: 'SYSTEM', reason: 'scheduler' }],
    ])('refuses %s, before the store is asked', async (_, actor) => {
      const id = await seed('Ada', PRODUCT);
      const asked = [vi.spyOn(reader, 'page'), vi.spyOn(reader, 'findById')];
      expect(expectErr(await list.execute({ actor, productId: PRODUCT }), InsufficientRoleError).required).toBe('PLATFORM_ADMIN');
      expect(expectErr(await get.execute({ actor, agentId: id }), InsufficientRoleError).required).toBe('PLATFORM_ADMIN');
      for (const spy of asked) expect(spy).not.toHaveBeenCalled(); // so "not found" is no oracle for outsiders
    });

    it('lets a platform admin read, even without a membership anywhere, and even themselves', async () => {
      const id = await seed('Ada');
      expectOk(await list.execute({ actor: admin }));
      expectOk(await get.execute({ actor: { ...admin, agentId: id }, agentId: id }));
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

  describe('GetAgent', () => {
    it('answers the agent, found by any spelling of its id', async () => {
      const id = await seed('Ada', PRODUCT);
      const row = expectOk(await get.execute({ actor: admin, agentId: id.toUpperCase() }));
      expect(row).toEqual({ id, displayName: 'Ada', active: true, platformAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], identities: [{ provider: 'google' }] });
    });

    it.each([['an agent that does not exist', '00000000-0000-7000-8000-0000000000ff'], ['text that is not an id', 'ada@example.test']])('does not find %s, and does not repeat what was typed', async (_, typed) => {
      const refused = expectErr(await get.execute({ actor: admin, agentId: typed }), AgentNotFoundError);
      expect(refused.message).not.toContain('ada@example.test');
    });
  });
});
