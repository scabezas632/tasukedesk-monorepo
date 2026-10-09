import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryTeamReader } from '../../../../test/in-memory/in-memory-team.reader.js';
import { InMemoryTeamRepository } from '../../../../test/in-memory/in-memory-team.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { encodeIdCursor } from '../../../shared/application/page-query.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ProductAdministrationNotAllowedError } from '../../domain/product.errors.js';
import { TeamNotFoundError } from '../../domain/team.errors.js';
import { Team } from '../../domain/team.js';
import { GetTeam } from '../get-team.js';
import { ListTeams } from '../list-teams.js';
import { ProductMemberReadPolicy } from '../product-member-read.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER = '00000000-0000-7000-8000-0000000000bb';
const AGENT = '00000000-0000-7000-8000-0000000000a1';
const agentWith = (...memberships: Array<[string, ProductRole]>): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: '00000000-0000-7000-8000-00000000ad02',
  platformAdmin: false,
  memberships: memberships.map(([productId, role]) => ({ productId, role })),
  teamIds: [],
});
const adminOfProduct = agentWith([PRODUCT, 'PRODUCT_ADMIN']);

/**
 * Reading the teams (ADR-0017): teams are configuration of the product, so they are read by everybody who holds a role in it (ADR-0038). The platform mark
 * does not run a product it has no membership in. The policy answers before the store is asked.
 */
describe('reading the teams: ListTeams and GetTeam', () => {
  let repository: InMemoryTeamRepository;
  let reader: InMemoryTeamReader;
  let list: ListTeams;
  let get: GetTeam;
  let ctx: ReturnType<DefaultDomainContextFactory['create']>;

  beforeEach(() => {
    repository = new InMemoryTeamRepository();
    reader = new InMemoryTeamReader(repository);
    const policy = new ProductMemberReadPolicy();
    list = new ListTeams(reader, policy);
    get = new GetTeam(reader, policy);
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  });
  const seed = async (name: string, level: number, productId = PRODUCT, members: string[] = []): Promise<string> => {
    const team = expectOk(Team.create({ productId, name, level }, ctx));
    for (const member of members) expectOk(team.addMember(member, ctx));
    expectOk(await repository.save(team));
    return team.id;
  };

  describe('who may', () => {
    it.each<[string, ActorRef]>([
      ['a PRODUCT_ADMIN of another product', agentWith([OTHER, 'PRODUCT_ADMIN'])],
      ['a platform admin without a membership', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', platformAdmin: true, memberships: [], teamIds: [] }],
      ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'c', productId: PRODUCT, companyScope: false }],
      ['a service, whatever its scopes', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: 'k', scopes: ['tickets:create', 'tickets:read', 'analytics:read'] }],
    ])('refuses %s, before the store is asked about the product', async (_, actor) => {
      await seed('Mesa de ayuda', 1);
      const asked = vi.spyOn(reader, 'page');
      expect(expectErr(await list.execute({ actor, productId: PRODUCT }), ProductAdministrationNotAllowedError).required).toBe('PRODUCT_MEMBER');
      expect(asked).not.toHaveBeenCalled();
    });

    it.each<[string, ProductRole]>([['an AGENT', 'AGENT'], ['a SUPERVISOR', 'SUPERVISOR']])('answers the teams, in a list and by id, to %s of the product (ADR-0038)', async (_, role) => {
      const id = await seed('Mesa de ayuda', 1, PRODUCT, [AGENT]);
      const actor = agentWith([PRODUCT, role]);
      expect(expectOk(await list.execute({ actor, productId: PRODUCT })).items.map((row) => row.id)).toEqual([id]);
      expect(expectOk(await get.execute({ actor, teamId: id })).memberIds).toEqual([AGENT]);
    });

    it('refuses the same way a product that does not exist: it is no oracle for outsiders', async () => {
      expectErr(await list.execute({ actor: agentWith([OTHER, 'PRODUCT_ADMIN']), productId: '00000000-0000-7000-8000-0000000000ee' }), ProductAdministrationNotAllowedError);
    });
  });

  describe('ListTeams', () => {
    it('answers the teams of the product newest first, a page at a time, none of another product, with a cursor to the rest and none after the last page', async () => {
      const [a, b, c] = [await seed('A', 1), await seed('B', 2), await seed('C', 2)];
      await seed('Of another product', 1, OTHER);
      const first = expectOk(await list.execute({ actor: adminOfProduct, productId: PRODUCT, limit: 2 }));
      expect(first.items.map((row) => row.id)).toEqual([c, b]);
      expect(first.nextCursor).toBe(encodeIdCursor(b));
      const second = expectOk(await list.execute({ actor: adminOfProduct, productId: PRODUCT, limit: 2, ...(first.nextCursor === null ? {} : { cursor: first.nextCursor }) }));
      expect(second.items.map((row) => row.id)).toEqual([a]);
      expect(second.nextCursor).toBeNull();
    });

    it('answers an empty page for a product that has no team yet', async () => {
      expect(expectOk(await list.execute({ actor: adminOfProduct, productId: PRODUCT }))).toEqual({ items: [], nextCursor: null });
    });

    it('tells what a team is: its name, level, whether it is the help desk and who belongs to it by id', async () => {
      const id = await seed('Mesa de ayuda', 1, PRODUCT, [AGENT]);
      expect(expectOk(await list.execute({ actor: adminOfProduct, productId: PRODUCT })).items).toEqual([{ id, productId: PRODUCT, name: 'Mesa de ayuda', level: 1, helpDesk: true, memberIds: [AGENT] }]);
    });

    it('finds the product by any spelling of its id', async () => {
      const id = await seed('A', 1);
      expect(expectOk(await list.execute({ actor: adminOfProduct, productId: PRODUCT.toUpperCase() })).items.map((row) => row.id)).toEqual([id]);
    });

    it.each([
      ['a limit of zero', { limit: 0 }, 'limit'],
      ['a limit over 100', { limit: 101 }, 'limit'],
      ['a cursor the API did not make', { cursor: 'not-a-cursor' }, 'cursor'],
    ] as const)('refuses %s naming the field and never the value', async (_, query, field) => {
      const refused = expectErr(await list.execute({ actor: adminOfProduct, productId: PRODUCT, ...query }), InvalidListQueryError);
      expect(refused.field).toBe(field);
      expect(refused.message).not.toContain('not-a-cursor');
    });
  });

  describe('GetTeam', () => {
    it('answers the team to the PRODUCT_ADMIN of its product, in any spelling of its id', async () => {
      const id = await seed('Facturación', 2, PRODUCT, [AGENT]);
      const found = expectOk(await get.execute({ actor: adminOfProduct, teamId: id.toUpperCase() }));
      expect(found).toEqual({ id, productId: PRODUCT, name: 'Facturación', level: 2, helpDesk: false, memberIds: [AGENT] });
    });

    it('refuses everybody who holds no role in the product of the team, like every other action on a team (the team is read first: its product comes from it)', async () => {
      const id = await seed('Facturación', 2);
      for (const actor of [agentWith([OTHER, 'SUPERVISOR']), agentWith([OTHER, 'PRODUCT_ADMIN'])]) expectErr(await get.execute({ actor, teamId: id }), ProductAdministrationNotAllowedError);
    });

    it('answers TeamNotFoundError for a team that does not exist or a value that is not an id, without asking the store about the latter or repeating it', async () => {
      await seed('A', 1);
      expectErr(await get.execute({ actor: adminOfProduct, teamId: '00000000-0000-7000-8000-0000000000ee' }), TeamNotFoundError);
      const asked = vi.spyOn(reader, 'findById');
      const refused = expectErr(await get.execute({ actor: adminOfProduct, teamId: 'ada@example.test' }), TeamNotFoundError);
      expect(refused.message).not.toContain('ada@example.test');
      expect(asked).not.toHaveBeenCalled();
    });
  });
});
