import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { HelpDeskAlreadyExistsError } from '../../../domain/team.errors.js';
import { Team } from '../../../domain/team.js';
import type { TeamRepository } from '../../../domain/team.repository.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

export interface TeamRepositoryWorld {
  readonly repository: TeamRepository;
  reset(): Promise<void>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
export const ADA = '00000000-0000-7000-8000-00000000a001';
export const GRACE = '00000000-0000-7000-8000-00000000a002';

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function teamRepositoryContract(make: () => Promise<TeamRepositoryWorld>): void {
  let world: TeamRepositoryWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });
  const aTeam = (level: number, productId = PRODUCT, name = `Team ${level}`): Team => expectOk(Team.create({ productId, name, level }, ctx));
  const stored = async (team: Team): Promise<Team> => (await world.repository.findById(team.id)).unwrap();

  describe('TeamRepository contract', () => {
    it('persists and reloads every field, members included, with the version', async () => {
      const team = aTeam(2);
      expectOk(team.addMember(ADA, ctx));
      expectOk(team.addMember(GRACE, ctx));
      expectOk(await world.repository.save(team));
      expect((await stored(team)).toSnapshot()).toEqual({ ...team.toSnapshot(), version: 1 });
    });

    it('answers None for an unknown id', async () => {
      expect((await world.repository.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
    });

    it('returns Err(ConcurrencyError) on a stale write, keeping the stored state', async () => {
      const team = aTeam(2);
      expectOk(await world.repository.save(team));
      const [a, b] = [await stored(team), await stored(team)];
      expectOk(a.addMember(ADA, ctx));
      expectOk(b.addMember(GRACE, ctx));
      expectOk(await world.repository.save(a));
      expectErr(await world.repository.save(b), ConcurrencyError);
      expect((await stored(team)).toSnapshot().members).toEqual([ADA]);
    });

    describe('one level-1 team per product (ADR-0025)', () => {
      it('finds the help desk of a product, and only that of the product asked', async () => {
        const helpDesk = aTeam(1, PRODUCT, 'Help desk');
        expectOk(await world.repository.save(helpDesk));
        expectOk(await world.repository.save(aTeam(2)));
        expect((await world.repository.findHelpDesk(PRODUCT)).unwrap().id).toBe(helpDesk.id);
        expect((await world.repository.findHelpDesk(OTHER_PRODUCT)).isNone()).toBe(true);
      });

      it('answers None while the product has only specialist teams', async () => {
        expectOk(await world.repository.save(aTeam(2)));
        expect((await world.repository.findHelpDesk(PRODUCT)).isNone()).toBe(true);
      });

      it('rejects a second level-1 team in the same product and stores nothing of it', async () => {
        expectOk(await world.repository.save(aTeam(1)));
        const second = aTeam(1, PRODUCT, 'Another help desk');
        expectErr(await world.repository.save(second), HelpDeskAlreadyExistsError);
        expect((await world.repository.findById(second.id)).isNone()).toBe(true);
      });

      it('lets two products have one level-1 team each, and a product have any number of higher levels', async () => {
        expectOk(await world.repository.save(aTeam(1, PRODUCT)));
        expectOk(await world.repository.save(aTeam(1, OTHER_PRODUCT)));
        for (const level of [2, 2, 3]) expectOk(await world.repository.save(aTeam(level)));
      });

      it('rejects moving a team to level 1 while the product has a help desk, keeping the stored level', async () => {
        expectOk(await world.repository.save(aTeam(1)));
        const specialist = aTeam(2);
        expectOk(await world.repository.save(specialist));
        const loaded = await stored(specialist);
        expectOk(loaded.changeLevel(1, ctx));
        expectErr(await world.repository.save(loaded), HelpDeskAlreadyExistsError);
        expect((await stored(specialist)).toSnapshot()).toMatchObject({ level: 2, version: 1 });
      });

      it('frees the slot when the help desk moves to another level', async () => {
        const helpDesk = aTeam(1);
        expectOk(await world.repository.save(helpDesk));
        const loaded = await stored(helpDesk);
        expectOk(loaded.changeLevel(2, ctx));
        expectOk(await world.repository.save(loaded));
        expect((await world.repository.findHelpDesk(PRODUCT)).isNone()).toBe(true);
        expectOk(await world.repository.save(aTeam(1, PRODUCT, 'New help desk')));
      });

      it('lets the help desk be saved again without conflicting with itself', async () => {
        const helpDesk = aTeam(1);
        expectOk(await world.repository.save(helpDesk));
        const loaded = await stored(helpDesk);
        expectOk(loaded.addMember(ADA, ctx));
        expectOk(await world.repository.save(loaded));
      });
    });

    it('lists the ids of the teams an agent belongs to, across products, and nothing for a stranger', async () => {
      const [a, b, c] = [aTeam(1, PRODUCT), aTeam(2, OTHER_PRODUCT), aTeam(2, PRODUCT)];
      expectOk(a.addMember(ADA, ctx));
      expectOk(b.addMember(ADA, ctx));
      expectOk(b.addMember(GRACE, ctx));
      expectOk(c.addMember(GRACE, ctx));
      for (const team of [a, b, c]) expectOk(await world.repository.save(team));
      expect([...(await world.repository.findIdsByMember(ADA))].sort()).toEqual([a.id, b.id].sort());
      expect([...(await world.repository.findIdsByMember(GRACE))].sort()).toEqual([b.id, c.id].sort());
      expect(await world.repository.findIdsByMember('00000000-0000-7000-8000-0000000000ff')).toEqual([]);
    });

    it('stops listing a team once the agent is removed from it', async () => {
      const team = aTeam(2);
      expectOk(team.addMember(ADA, ctx));
      expectOk(await world.repository.save(team));
      const loaded = await stored(team);
      expectOk(loaded.removeMember(ADA, ctx));
      expectOk(await world.repository.save(loaded));
      expect(await world.repository.findIdsByMember(ADA)).toEqual([]);
    });

  describe('TeamRepository isolation between tenants (ADR-0030)', () => {
    it('never reads, lists or updates a team of another tenant', async () => {
      const team = aTeam(1);
      expectOk(team.addMember(ADA, ctx));
      expectOk(await world.repository.save(team));
      const loaded = await stored(team);
      await inTenant(OTHER_TENANT_ID, async () => {
        expect((await world.repository.findById(team.id)).isNone()).toBe(true);
        expect((await world.repository.findHelpDesk(PRODUCT)).isNone()).toBe(true);
        expect(await world.repository.findIdsByMember(ADA)).toEqual([]);
        expectOk(loaded.removeMember(ADA, ctx));
        expectErr(await world.repository.save(loaded), ConcurrencyError);
      });
      expect((await stored(team)).toSnapshot()).toMatchObject({ members: [ADA], version: 1 });
    });

    it('keeps one help desk per product within a tenant only: the slot of another tenant never clashes', async () => {
      expectOk(await world.repository.save(aTeam(1)));
      expectOk(await inTenant(OTHER_TENANT_ID, () => world.repository.save(aTeam(1))));
    });
  });
  });
}

export { describe };
