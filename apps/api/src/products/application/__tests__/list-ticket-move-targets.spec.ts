import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryGroupMembershipDirectory } from '../../../../test/in-memory/in-memory-group-membership.directory.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTeamRepository } from '../../../../test/in-memory/in-memory-team.repository.js';
import { InMemoryTicketMoveTargetsReader } from '../../../../test/in-memory/in-memory-ticket-move-targets.reader.js';
import { InMemoryTopicTreeRepository } from '../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ProductAdministrationNotAllowedError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { Team } from '../../domain/team.js';
import { TopicTree } from '../../domain/topic-tree.js';
import { ListTicketMoveTargets } from '../list-ticket-move-targets.js';

const ADA = '00000000-0000-7000-8000-00000000ad02';
const SOME_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GROUP = '00000000-0000-7000-8000-0000000000d1';

const agent = (overrides: Partial<Extract<ActorRef, { type: 'AGENT' }>> = {}): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [], ...overrides });

describe('the destinations of a move (ADR-0095 section 2): ListTicketMoveTargets', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
  let products: InMemoryProductRepository;
  let teams: InMemoryTeamRepository;
  let trees: InMemoryTopicTreeRepository;
  let groups: InMemoryGroupMembershipDirectory;
  let list: ListTicketMoveTargets;

  const aProduct = async (name: string, prefix: string, options: { helpDesk?: boolean; active?: boolean } = {}): Promise<string> => {
    const created = expectOk(Product.create({ name, prefix, timeZone: 'America/Santiago' }, ctx));
    const product = options.active === false ? Product.fromSnapshot({ ...created.toSnapshot(), active: false }) : created;
    expectOk(await products.save(product));
    if (options.helpDesk !== false) expectOk(await teams.save(expectOk(Team.create({ productId: product.id, name: `${name} help desk`, level: 1 }, ctx))));
    return product.id;
  };

  beforeEach(() => {
    products = new InMemoryProductRepository();
    teams = new InMemoryTeamRepository();
    trees = new InMemoryTopicTreeRepository();
    groups = new InMemoryGroupMembershipDirectory();
    list = new ListTicketMoveTargets(new InMemoryTicketMoveTargetsReader(products, teams, trees), groups);
  });

  it('answers the active products that take tickets by name, each with its active topics by level and by name within a level', async () => {
    const portal = await aProduct('Portal', 'POR');
    const billing = await aProduct('Facturación', 'FAC');
    await aProduct('Sin mesa', 'SMA', { helpDesk: false });
    await aProduct('Viejo', 'VIE', { active: false });
    const tree = expectOk(TopicTree.plant(portal));
    const vpn = expectOk(tree.addTopic({ name: 'VPN', parentTopicId: null }, ctx));
    const access = expectOk(tree.addTopic({ name: 'Accesos', parentTopicId: null }, ctx));
    const laptop = expectOk(tree.addTopic({ name: 'Notebook', parentTopicId: access }, ctx));
    const gone = expectOk(tree.addTopic({ name: 'Archivado', parentTopicId: null }, ctx));
    expectOk(tree.archiveTopic(gone, ctx));
    expectOk(await trees.save(tree));

    expect(expectOk(await list.execute({ actor: agent() }))).toEqual({
      items: [
        { id: billing, name: 'Facturación', topics: [] },
        {
          id: portal,
          name: 'Portal',
          topics: [
            { id: access, name: 'Accesos', parentTopicId: null, depth: 1 },
            { id: vpn, name: 'VPN', parentTopicId: null, depth: 1 },
            { id: laptop, name: 'Notebook', parentTopicId: access, depth: 2 },
          ],
        },
      ],
    });
  });

  it.each<[string, ActorRef]>([
    ['an agent without a role anywhere', agent()],
    ['an AGENT of another product', agent({ memberships: [{ productId: SOME_PRODUCT, role: 'AGENT' }] })],
    ['the tenant admin', agent({ tenantAdmin: true })],
  ])('answers them to %s: the mover needs no role in the destination', async (_, actor) => {
    const portal = await aProduct('Portal', 'POR');
    expect(expectOk(await list.execute({ actor })).items.map((t) => t.id)).toEqual([portal]);
  });

  it('answers an empty list when no product takes tickets', async () => {
    await aProduct('Sin mesa', 'SMA', { helpDesk: false });
    expect(expectOk(await list.execute({ actor: agent() }))).toEqual({ items: [] });
  });

  it.each<[string, ActorRef]>([
    ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ADA, productId: SOME_PRODUCT, companyScope: false }],
    ['an API key', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: SOME_PRODUCT, apiKeyId: ADA, scopes: ['tickets:read'] }],
    ['an automation rule', { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: SOME_PRODUCT, ruleId: ADA }],
    ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' }],
  ])('refuses %s: only agents move tickets', async (_, actor) => {
    await aProduct('Portal', 'POR');
    expectErr(await list.execute({ actor }), ProductAdministrationNotAllowedError);
  });

  describe('for a ticket that entered through a product group (ADR-0116 §13)', () => {
    it('answers only the products that are members of that group now, by name', async () => {
      const portal = await aProduct('Portal', 'POR');
      const billing = await aProduct('Facturación', 'FAC');
      const left = await aProduct('Antiguo', 'ANT');
      await aProduct('Fuera', 'FUE');
      groups.add(GROUP, portal, billing, left);
      groups.remove(GROUP, left);
      expect(expectOk(await list.execute({ actor: agent(), groupId: GROUP.toUpperCase() })).items.map((t) => t.id)).toEqual([billing, portal]);
      expect(groups.asked).toEqual([{ groupId: GROUP }]); // the id canonicalized
    });

    it('answers only the members that take tickets, and none for a group without members or that does not exist', async () => {
      const portal = await aProduct('Portal', 'POR');
      const closed = await aProduct('Viejo', 'VIE', { active: false });
      groups.add(GROUP, portal, closed);
      expect(expectOk(await list.execute({ actor: agent(), groupId: GROUP })).items.map((t) => t.id)).toEqual([portal]);
      expect(expectOk(await list.execute({ actor: agent(), groupId: SOME_PRODUCT }))).toEqual({ items: [] });
      expect(expectOk(await list.execute({ actor: agent(), groupId: 'not-an-id' }))).toEqual({ items: [] });
    });

    it('asks no group without one: every product that takes tickets', async () => {
      const portal = await aProduct('Portal', 'POR');
      expect(expectOk(await list.execute({ actor: agent() })).items.map((t) => t.id)).toEqual([portal]);
      expect(groups.asked).toEqual([]);
    });
  });
});
