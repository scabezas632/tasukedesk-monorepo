import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentReader } from '../../../../test/in-memory/in-memory-agent.reader.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { encodeIdCursor } from '../../../shared/application/page-query.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ProductAdministrationNotAllowedError } from '../../../shared/kernel/product-access.errors.js';
import { ProductMemberReadPolicy } from '../../../shared/kernel/product-member-read.policy.js';
import { Agent } from '../../domain/agent.js';
import { InvalidListQueryError } from '../../domain/identity.errors.js';
import { ListProductAgents } from '../list-product-agents.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-00000000ab0a'; // an id WITH letters: its upper case is another text
const OTHER = '00000000-0000-7000-8000-0000000000bb';
const SECRET_EMAIL = 'ada.canary@example.test';
const memberOf = (productId: string, role: ProductRole, tenantAdmin = false): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: '00000000-0000-7000-8000-00000000ad02',
  tenantAdmin,
  memberships: [{ productId, role }],
  teamIds: [],
});

/**
 * The directory of the agents of a product (ADR-0038): everybody who holds a role in it reads WHO the other members are, by id and display name, to put a name on the ids of the
 * tickets. Never the e-mail, the identities, the roles or the platform mark: those are the administrators' (ADR-0036). The policy answers before the store is asked.
 */
describe('reading the agents of a product as a member: ListProductAgents', () => {
  let repository: InMemoryAgentRepository;
  let reader: InMemoryAgentReader;
  let list: ListProductAgents;
  let ctx: ReturnType<DefaultDomainContextFactory['create']>;

  beforeEach(() => {
    repository = new InMemoryAgentRepository();
    reader = new InMemoryAgentReader(repository);
    list = new ListProductAgents(reader, new ProductMemberReadPolicy());
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  });
  const seed = async (name: string, ...roles: Array<[string, ProductRole]>): Promise<string> => {
    const agent = expectOk(Agent.register({ displayName: name, email: SECRET_EMAIL }, ctx));
    expectOk(agent.linkIdentity({ provider: 'google', subject: `subject-of-${name}` }, ctx));
    for (const [productId, role] of roles) expectOk(agent.grantProductRole(productId, role, ctx));
    expectOk(await repository.save(agent));
    return agent.id;
  };

  describe('who may', () => {
    it.each<[string, ProductRole]>([['an AGENT', 'AGENT'], ['a SUPERVISOR', 'SUPERVISOR'], ['a PRODUCT_ADMIN', 'PRODUCT_ADMIN']])('lets %s of the product read', async (_, role) => {
      const ada = await seed('Ada', [PRODUCT, 'AGENT']);
      expect(expectOk(await list.execute({ actor: memberOf(PRODUCT, role), productId: PRODUCT })).items.map((row) => row.id)).toEqual([ada]);
    });

    it.each<[string, ActorRef]>([
      ['an AGENT of another product', memberOf(OTHER, 'AGENT')],
      ['a PRODUCT_ADMIN of another product', memberOf(OTHER, 'PRODUCT_ADMIN')],
      ['a platform admin without a role in the product (the mark gives no access, ADR-0017)', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', tenantAdmin: true, memberships: [], teamIds: [] }],
      ['an agent without roles', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', tenantAdmin: false, memberships: [], teamIds: [] }],
      ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'c', productId: PRODUCT, companyScope: false }],
      ['a service, whatever its scopes', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: 'k', scopes: ['tickets:create', 'tickets:read', 'analytics:read'] }],
      ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }],
    ])('refuses %s, before the store is asked', async (_, actor) => {
      await seed('Ada', [PRODUCT, 'AGENT']);
      const asked = vi.spyOn(reader, 'page');
      expect(expectErr(await list.execute({ actor, productId: PRODUCT }), ProductAdministrationNotAllowedError).required).toBe('PRODUCT_MEMBER');
      expect(asked).not.toHaveBeenCalled();
    });

    it('refuses the same way a product that does not exist or is not an id: it is no oracle for outsiders', async () => {
      const outsider = memberOf(OTHER, 'AGENT');
      for (const productId of ['00000000-0000-7000-8000-0000000000ee', 'ada@example.test']) expectErr(await list.execute({ actor: outsider, productId }), ProductAdministrationNotAllowedError);
    });
  });

  describe('what it answers', () => {
    it('answers the agents that hold a role in the product, newest first, a page at a time, none of another product, with a cursor to the rest and none after the last page', async () => {
      const [a, b, c] = [await seed('A', [PRODUCT, 'AGENT']), await seed('B', [PRODUCT, 'SUPERVISOR']), await seed('C', [PRODUCT, 'PRODUCT_ADMIN'])];
      await seed('Of another product', [OTHER, 'AGENT']);
      await seed('Of none');
      const actor = memberOf(PRODUCT, 'AGENT');
      const first = expectOk(await list.execute({ actor, productId: PRODUCT, limit: 2 }));
      expect(first.items.map((row) => row.id)).toEqual([c, b]);
      expect(first.nextCursor).toBe(encodeIdCursor(b));
      const second = expectOk(await list.execute({ actor, productId: PRODUCT, limit: 2, ...(first.nextCursor === null ? {} : { cursor: first.nextCursor }) }));
      expect(second.items.map((row) => row.id)).toEqual([a]);
      expect(second.nextCursor).toBeNull();
    });

    it('tells who they are and whether they are active, and nothing more: no e-mail, identities, roles or platform mark', async () => {
      const id = await seed('Ada', [PRODUCT, 'AGENT'], [OTHER, 'PRODUCT_ADMIN']);
      const [row] = expectOk(await list.execute({ actor: memberOf(PRODUCT, 'AGENT'), productId: PRODUCT })).items;
      expect(row).toEqual({ id, displayName: 'Ada', active: true, avatar: null, assignable: true });
      expect(JSON.stringify(row)).not.toMatch(/ada\.canary|subject-of|google|PRODUCT_ADMIN|tenantAdmin/);
    });

    it('keeps listing a deactivated agent, marked inactive: the tickets it worked still name it', async () => {
      const id = await seed('Gone', [PRODUCT, 'AGENT']);
      const gone = (await repository.findById(id)).unwrap();
      expectOk(gone.deactivate(ctx));
      expectOk(await repository.save(gone));
      expect(expectOk(await list.execute({ actor: memberOf(PRODUCT, 'AGENT'), productId: PRODUCT })).items).toEqual([{ id, displayName: 'Gone', active: false, avatar: null, assignable: false }]);
    });

    // ADR-0121 §4, §5: the directory keeps every role holder (the tickets a VIEWER read still name it), and marks whom the pickers may offer.
    it('marks as assignable the active agents with at least AGENT in THIS product, never a VIEWER of it, whatever they hold elsewhere', async () => {
      const viewer = await seed('Viewer', [PRODUCT, 'VIEWER'], [OTHER, 'PRODUCT_ADMIN']);
      const agentHere = await seed('Agent', [PRODUCT, 'AGENT'], [OTHER, 'VIEWER']);
      const supervisor = await seed('Supervisor', [PRODUCT, 'SUPERVISOR']);
      const rows = expectOk(await list.execute({ actor: memberOf(PRODUCT, 'VIEWER'), productId: PRODUCT })).items;
      expect(Object.fromEntries(rows.map((row) => [row.id, row.assignable]))).toEqual({ [viewer]: false, [agentHere]: true, [supervisor]: true });
      expect(JSON.stringify(rows)).not.toMatch(/VIEWER|PRODUCT_ADMIN|SUPERVISOR"|ada\.canary/);
    });

    it('finds the product by any spelling of its id', async () => {
      const id = await seed('Ada', [PRODUCT, 'AGENT']);
      expect(expectOk(await list.execute({ actor: memberOf(PRODUCT, 'AGENT'), productId: PRODUCT.toUpperCase() })).items.map((row) => row.id)).toEqual([id]);
    });

    it.each([
      ['a limit of zero', { limit: 0 }, 'limit'],
      ['a limit over 100', { limit: 101 }, 'limit'],
      ['a cursor the API did not make', { cursor: 'not-a-cursor' }, 'cursor'],
    ] as const)('refuses %s naming the field and never the value', async (_, query, field) => {
      const refused = expectErr(await list.execute({ actor: memberOf(PRODUCT, 'AGENT'), productId: PRODUCT, ...query }), InvalidListQueryError);
      expect(refused.field).toBe(field);
      expect(refused.message).not.toContain('not-a-cursor');
    });
  });
});
