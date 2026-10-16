import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Team } from '../team.js';
import type { CreateTeamInput } from '../team.js';
import { InvalidTeamDataError, TeamMemberAlreadyExistsError, TeamMemberNotFoundError } from '../team.errors.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ADMIN = '00000000-0000-7000-8000-00000000ad01';
const ADA = '00000000-0000-7000-8000-00000000a001';
const GRACE = '00000000-0000-7000-8000-00000000a002';

describe('Team (ADR-0019, ADR-0025)', () => {
  let ctx: DomainContext;
  beforeEach(() => {
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({
      actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] },
    });
  });
  const input = (overrides: Partial<CreateTeamInput> = {}): CreateTeamInput => ({ productId: PRODUCT, name: 'Help desk', level: 1, ...overrides });
  const aTeam = (overrides: Partial<CreateTeamInput> = {}): Team => {
    const team = expectOk(Team.create(input(overrides), ctx));
    team.acknowledgeEvents(team.peekEvents()); // the tests below look at what happens AFTER creation
    return team;
  };

  describe('create', () => {
    it('starts without members, unversioned, in its product at the given level', () => {
      const team = expectOk(Team.create(input({ name: '  Onboarding ', level: 2 }), ctx));
      expect(team.toSnapshot()).toEqual({ id: team.id, version: 0, productId: PRODUCT, name: 'Onboarding', level: 2, members: [] });
    });

    it('records one event with ids and the level, and never the name', () => {
      const team = expectOk(Team.create(input(), ctx));
      expect(team.peekEvents().map((e) => [e.type, e.payload, e.productId, e.aggregateType, e.aggregateId])).toEqual([
        ['products.team-created', { teamId: team.id, productId: PRODUCT, level: 1 }, PRODUCT, 'Team', team.id],
      ]);
      expect(JSON.stringify(team.peekEvents())).not.toContain('Help desk');
    });

    it.each([
      ['an empty name', { name: ' ' }, 'name'],
      ['a name over 100 characters', { name: 'x'.repeat(101) }, 'name'],
      ['a product id that is not a UUID', { productId: 'ibu' }, 'productId'],
      ['level 0', { level: 0 }, 'level'],
      ['a negative level', { level: -1 }, 'level'],
      ['a fractional level', { level: 1.5 }, 'level'],
      ['a level that is not a number', { level: Number.NaN }, 'level'],
      ['an unsafe level', { level: Number.MAX_SAFE_INTEGER + 1 }, 'level'],
    ] as const)('rejects %s', (_, overrides, field) => {
      expect(expectErr(Team.create(input(overrides), ctx), InvalidTeamDataError).field).toBe(field);
    });

    it.each([1, 2, 3, 10])('accepts level %i', (level) => {
      expect(expectOk(Team.create(input({ level }), ctx)).toSnapshot().level).toBe(level);
    });
  });

  it('is the help desk exactly when its level is 1 (ADR-0019: isHelpDesk is not a separate datum)', () => {
    expect(aTeam({ level: 1 }).isHelpDesk()).toBe(true);
    expect(aTeam({ level: 2 }).isHelpDesk()).toBe(false);
  });

  describe('changeLevel', () => {
    it('moves the team and records the old and the new level', () => {
      const team = aTeam({ level: 2 });
      expectOk(team.changeLevel(3, ctx));
      expect(team.toSnapshot().level).toBe(3);
      expect(team.peekEvents().map((e) => [e.type, e.payload])).toEqual([['products.team-level-changed', { teamId: team.id, productId: PRODUCT, from: 2, to: 3 }]]);
    });

    it('is idempotent: the same level changes nothing and records nothing', () => {
      const team = aTeam({ level: 2 });
      expectOk(team.changeLevel(2, ctx));
      expect(team.peekEvents()).toEqual([]);
    });

    it.each([0, -3, 2.5, Number.NaN])('rejects level %s and keeps the current one', (level) => {
      const team = aTeam({ level: 2 });
      expect(expectErr(team.changeLevel(level, ctx), InvalidTeamDataError).field).toBe('level');
      expect(team.toSnapshot().level).toBe(2);
      expect(team.peekEvents()).toEqual([]);
    });
  });

  describe('rename', () => {
    it('keeps the trimmed name in one Unicode form and records ids only, never a name (golden rule 7)', () => {
      const team = aTeam({ name: 'Help desk', level: 2 });
      expectOk(team.rename('  Soporte\tN2 ', ctx));
      expect(team.toSnapshot()).toMatchObject({ name: 'Soporte\tN2', level: 2 });
      expect(team.peekEvents().map((e) => [e.type, e.payload, e.productId])).toEqual([['products.team-renamed', { teamId: team.id, productId: PRODUCT }, PRODUCT]]);
      expect(JSON.stringify(team.peekEvents())).not.toMatch(/Soporte|Help desk/);
    });

    it('is idempotent: the name it already has, once trimmed, changes nothing and records nothing', () => {
      const team = aTeam({ name: 'Help desk' });
      expectOk(team.rename(' Help desk ', ctx));
      expect(team.peekEvents()).toEqual([]);
    });

    it.each([['blank', ' \n '], ['101 characters', 'x'.repeat(101)]])('refuses a %s name with the creation\'s rule and keeps the old one', (_, name) => {
      const team = aTeam({ name: 'Help desk' });
      expect(expectErr(team.rename(name, ctx), InvalidTeamDataError).field).toBe('name');
      expect(team.toSnapshot().name).toBe('Help desk');
      expect(team.peekEvents()).toEqual([]);
    });
  });

  describe('members', () => {
    it('adds an agent once and records it with ids only', () => {
      const team = aTeam();
      expectOk(team.addMember(ADA, ctx));
      expect(team.toSnapshot().members).toEqual([ADA]);
      expect(team.peekEvents().map((e) => [e.type, e.payload])).toEqual([['products.team-member-added', { teamId: team.id, productId: PRODUCT, agentId: ADA }]]);
    });

    it('rejects a second addition of the same agent and records nothing for it', () => {
      const team = aTeam();
      expectOk(team.addMember(ADA, ctx));
      team.acknowledgeEvents(team.peekEvents());
      expectErr(team.addMember(ADA, ctx), TeamMemberAlreadyExistsError);
      expect(team.toSnapshot().members).toEqual([ADA]);
      expect(team.peekEvents()).toEqual([]);
    });

    it.each(['ada', '', ADA.toUpperCase()])('rejects an agent id that is not a canonical UUID (%j)', (agentId) => {
      expect(expectErr(aTeam().addMember(agentId, ctx), InvalidTeamDataError).field).toBe('agentId');
    });

    it('removes a member and keeps the others', () => {
      const team = aTeam();
      expectOk(team.addMember(ADA, ctx));
      expectOk(team.addMember(GRACE, ctx));
      team.acknowledgeEvents(team.peekEvents());
      expectOk(team.removeMember(ADA, ctx));
      expect(team.toSnapshot().members).toEqual([GRACE]);
      expect(team.peekEvents().map((e) => [e.type, e.payload])).toEqual([['products.team-member-removed', { teamId: team.id, productId: PRODUCT, agentId: ADA }]]);
    });

    it('rejects the removal of someone who is not a member', () => {
      const team = aTeam();
      expectErr(team.removeMember(ADA, ctx), TeamMemberNotFoundError);
      expect(team.peekEvents()).toEqual([]);
    });

    it('answers membership questions', () => {
      const team = aTeam();
      expectOk(team.addMember(ADA, ctx));
      expect(team.hasMember(ADA)).toBe(true);
      expect(team.hasMember(GRACE)).toBe(false);
    });
  });

  it('rebuilds from a snapshot without recording events, and does not share its member list', () => {
    const members = [ADA];
    const team = Team.fromSnapshot({ id: 't-1', version: 4, productId: PRODUCT, name: 'T', level: 2, members });
    members.push(GRACE);
    expect(team.toSnapshot()).toEqual({ id: 't-1', version: 4, productId: PRODUCT, name: 'T', level: 2, members: [ADA] });
    expect(team.peekEvents()).toEqual([]);
  });
});
