import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import type { TeamReader } from '../../../application/ports/team.reader.js';
import { Team } from '../../../domain/team.js';
import type { TeamRepository } from '../../../domain/team.repository.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

export interface TeamReaderWorld {
  readonly reader: TeamReader;
  readonly repository: TeamRepository;
  reset(): Promise<void>;
}

export const PRODUCT_A = '00000000-0000-7000-8000-0000000000aa';
export const PRODUCT_B = '00000000-0000-7000-8000-0000000000bb';
const MEMBER_1 = '00000000-0000-7000-8000-0000000000a1';
const MEMBER_2 = '00000000-0000-7000-8000-0000000000a2';

/** The suite both the in-memory and the Mongo team reader must pass (tdd-workflow, contract tests). */
export function teamReaderContract(make: () => Promise<TeamReaderWorld>): void {
  let world: TeamReaderWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });

  /** Stores a team; the ids the generator hands out grow, so each one is newer than the one before. Answers its id. */
  const seed = async (productId: string, name: string, level: number, members: string[] = []): Promise<string> => {
    const team = expectOk(Team.create({ productId, name, level }, ctx));
    for (const member of members) expectOk(team.addMember(member, ctx));
    expectOk(await world.repository.save(team));
    return team.id;
  };
  const idsOf = async (criteria: { productId: string; after?: string; limit: number }): Promise<string[]> => (await world.reader.page(criteria)).map((row) => row.id);

  describe('TeamReader contract', () => {
    it('lists the teams of a product newest first, a page at a time, each one once', async () => {
      const [a, b, c, d, e] = [await seed(PRODUCT_A, 'A', 1), await seed(PRODUCT_A, 'B', 2), await seed(PRODUCT_A, 'C', 2), await seed(PRODUCT_A, 'D', 3), await seed(PRODUCT_A, 'E', 3)];
      expect(await idsOf({ productId: PRODUCT_A, limit: 2 })).toEqual([e, d]);
      expect(await idsOf({ productId: PRODUCT_A, limit: 2, after: d })).toEqual([c, b]);
      expect(await idsOf({ productId: PRODUCT_A, limit: 2, after: b })).toEqual([a]);
      expect(await idsOf({ productId: PRODUCT_A, limit: 10 })).toEqual([e, d, c, b, a]);
      expect(await idsOf({ productId: PRODUCT_A, limit: 10, after: a })).toEqual([]);
    });

    it('answers the same page whatever is created between two pages: the order is the id, which no write changes', async () => {
      const [a, b, c] = [await seed(PRODUCT_A, 'A', 1), await seed(PRODUCT_A, 'B', 2), await seed(PRODUCT_A, 'C', 3)];
      const first = await idsOf({ productId: PRODUCT_A, limit: 1 });
      await seed(PRODUCT_A, 'Newer', 4);
      expect(first).toEqual([c]);
      expect(await idsOf({ productId: PRODUCT_A, limit: 5, after: c })).toEqual([b, a]);
    });

    it('lists only the teams of the product it is asked for', async () => {
      const a = await seed(PRODUCT_A, 'A', 1);
      const b = await seed(PRODUCT_B, 'B', 1);
      expect(await idsOf({ productId: PRODUCT_A, limit: 10 })).toEqual([a]);
      expect(await idsOf({ productId: PRODUCT_B, limit: 10 })).toEqual([b]);
      expect(await idsOf({ productId: '00000000-0000-7000-8000-0000000000cc', limit: 10 })).toEqual([]);
    });

    it('says what a team is: its name, level, whether it is the help desk, and its members by id', async () => {
      const helpDesk = await seed(PRODUCT_A, 'Mesa de ayuda', 1, [MEMBER_1, MEMBER_2]);
      const specialists = await seed(PRODUCT_A, 'Facturación', 2);
      const rows = await world.reader.page({ productId: PRODUCT_A, limit: 10 });
      expect(rows).toEqual([
        { id: specialists, productId: PRODUCT_A, name: 'Facturación', level: 2, helpDesk: false, memberIds: [] },
        { id: helpDesk, productId: PRODUCT_A, name: 'Mesa de ayuda', level: 1, helpDesk: true, memberIds: [MEMBER_1, MEMBER_2] },
      ]);
      expect(Object.keys(rows[0] ?? {}).sort()).toEqual(['helpDesk', 'id', 'level', 'memberIds', 'name', 'productId']);
    });

    it('answers nothing, instead of failing, for a product or a cursor that is not an id (the store has UUIDs and would throw)', async () => {
      await seed(PRODUCT_A, 'A', 1);
      expect(await idsOf({ productId: 'ada@example.test', limit: 5 })).toEqual([]);
      expect(await idsOf({ productId: PRODUCT_A, after: 'not-an-id', limit: 5 })).toEqual([]);
    });

    describe('findById', () => {
      it('answers the row of the team, the same one the list shows', async () => {
        const id = await seed(PRODUCT_A, 'Mesa de ayuda', 1, [MEMBER_1]);
        expect((await world.reader.findById(id)).unwrap()).toEqual((await world.reader.page({ productId: PRODUCT_A, limit: 1 }))[0]);
      });

      it('answers None for a team that does not exist and for text that is not an id', async () => {
        await seed(PRODUCT_A, 'A', 1);
        expect((await world.reader.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
        expect((await world.reader.findById('ada@example.test')).isNone()).toBe(true);
        expect((await world.reader.findById('')).isNone()).toBe(true);
      });
    });

    it('lists and finds only the teams of the tenant of the context (ADR-0030)', async () => {
      const here = await seed(PRODUCT_A, 'Here', 1);
      const there = await inTenant(OTHER_TENANT_ID, () => seed(PRODUCT_A, 'There', 1));
      expect(await idsOf({ productId: PRODUCT_A, limit: 10 })).toEqual([here]);
      expect(await inTenant(OTHER_TENANT_ID, () => idsOf({ productId: PRODUCT_A, limit: 10 }))).toEqual([there]);
      expect((await world.reader.findById(there)).isNone()).toBe(true);
    });
  });
}
