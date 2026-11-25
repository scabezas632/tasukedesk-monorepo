import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAgentProductAccess } from '../../../../test/fakes/fake-products-ports.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryTeamRepository } from '../../../../test/in-memory/in-memory-team.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { InvalidTeamDataError } from '../../domain/team.errors.js';
import { Team } from '../../domain/team.js';
import { RemoveAgentFromProductTeams } from '../remove-agent-from-product-teams.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const SYSTEM = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'product-role-revoked' } as const;
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const THIRD_PRODUCT = '00000000-0000-7000-8000-0000000000cc';
const ADA = '00000000-0000-7000-8000-00000000a001';
const GRACE = '00000000-0000-7000-8000-00000000a002';

/**
 * Cross-context invariant (ADR-0017): a team member holds at least AGENT in the team's product. Identity can revoke the
 * role; this is products' answer to that fact, so the invariant survives the revocation.
 */
describe('RemoveAgentFromProductTeams (reaction to identity.product-role-revoked)', () => {
  let teams: InMemoryTeamRepository;
  let access: FakeAgentProductAccess;
  let useCase: RemoveAgentFromProductTeams;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const ctx = contexts.create({ actor: SYSTEM });

  afterEach(() => {
    vi.restoreAllMocks(); // a spy on Team.prototype outlives the test that made it
  });
  beforeEach(() => {
    teams = new InMemoryTeamRepository();
    access = new FakeAgentProductAccess();
    useCase = new RemoveAgentFromProductTeams(teams, access, new InMemoryUnitOfWork(), contexts);
  });
  const aTeam = async (productId: string, level: number, members: readonly string[]): Promise<Team> => {
    const team = expectOk(Team.create({ productId, name: `Team ${level}`, level }, ctx));
    for (const member of members) expectOk(team.addMember(member, ctx));
    expectOk(await teams.save(team));
    teams.outbox.length = 0;
    return team;
  };
  const membersOf = async (team: Team): Promise<string[]> => (await teams.findById(team.id)).unwrap().toSnapshot().members;

  it('removes the agent from every team of that product, one event each, stamped with the system actor and its cause', async () => {
    const helpDesk = await aTeam(PRODUCT, 1, [ADA, GRACE]);
    const onboarding = await aTeam(PRODUCT, 2, [ADA]);
    const removed = expectOk(await useCase.execute({ actor: SYSTEM, agentId: ADA, productId: PRODUCT, correlationId: 'corr-1', causationId: 'event-1' }));
    expect(removed.removedFrom).toBe(2);
    expect(await membersOf(helpDesk)).toEqual([GRACE]); // the others stay
    expect(await membersOf(onboarding)).toEqual([]);
    expect(teams.outbox.map((e) => [e.type, e.aggregateId, e.actor, e.correlationId, e.causationId, e.payload])).toEqual(
      expect.arrayContaining([
        ['products.team-member-removed', helpDesk.id, { type: 'SYSTEM', id: 'product-role-revoked' }, 'corr-1', 'event-1', { teamId: helpDesk.id, productId: PRODUCT, agentId: ADA }],
        ['products.team-member-removed', onboarding.id, { type: 'SYSTEM', id: 'product-role-revoked' }, 'corr-1', 'event-1', { teamId: onboarding.id, productId: PRODUCT, agentId: ADA }],
      ]),
    );
    expect(teams.outbox).toHaveLength(2);
  });

  it('leaves the teams of OTHER products alone: the role that was revoked is a role in one product', async () => {
    const elsewhere = await aTeam(OTHER_PRODUCT, 1, [ADA]);
    const here = await aTeam(PRODUCT, 1, [ADA]);
    expect(expectOk(await useCase.execute({ actor: SYSTEM, agentId: ADA, productId: PRODUCT })).removedFrom).toBe(1);
    expect(await membersOf(elsewhere)).toEqual([ADA]);
    expect(await membersOf(here)).toEqual([]);
  });

  it('does nothing for an agent that is in no team of the product, and again on a second run (idempotent)', async () => {
    const team = await aTeam(PRODUCT, 1, [ADA]);
    expect(expectOk(await useCase.execute({ actor: SYSTEM, agentId: GRACE, productId: PRODUCT })).removedFrom).toBe(0);
    expectOk(await useCase.execute({ actor: SYSTEM, agentId: ADA, productId: PRODUCT }));
    teams.outbox.length = 0;
    expect(expectOk(await useCase.execute({ actor: SYSTEM, agentId: ADA, productId: PRODUCT })).removedFrom).toBe(0);
    expect(teams.outbox).toEqual([]);
    expect(await membersOf(team)).toEqual([]);
  });

  // Delivery is at-least-once and unordered: the event can arrive after the role was granted again. The CURRENT state
  // decides, never the event alone, or a late revocation would evict somebody who is entitled to be there.
  it('keeps the agent when the role was granted again before the event was processed', async () => {
    const team = await aTeam(PRODUCT, 1, [ADA]);
    access.give(ADA, PRODUCT, 'AGENT');
    expect(expectOk(await useCase.execute({ actor: SYSTEM, agentId: ADA, productId: PRODUCT })).removedFrom).toBe(0);
    expect(await membersOf(team)).toEqual([ADA]);
    expect(teams.outbox).toEqual([]);
  });

  // ADR-0121 §4: a VIEWER is never in a team. An agent downgraded to VIEWER is not entitled to stay, while a downgrade
  // that keeps at least AGENT (a supervisor made an agent) is.
  it('removes an agent that holds only VIEWER in the product now, and keeps one that still holds at least AGENT', async () => {
    const team = await aTeam(PRODUCT, 1, [ADA, GRACE]);
    access.give(ADA, PRODUCT, 'VIEWER');
    access.give(GRACE, PRODUCT, 'AGENT');
    expect(expectOk(await useCase.execute({ actor: SYSTEM, agentId: ADA, productId: PRODUCT })).removedFrom).toBe(1);
    expect(expectOk(await useCase.execute({ actor: SYSTEM, agentId: GRACE, productId: PRODUCT })).removedFrom).toBe(0);
    expect(await membersOf(team)).toEqual([GRACE]);
  });

  // A deactivated agent holds no role anywhere (the access query answers None for it), so it leaves every team. The role
  // is still read per team: an agent that holds one in some product stays in that product's teams.
  describe('without a product (the agent was deactivated)', () => {
    it('removes the agent from the teams of every product where it holds no role, and keeps the others', async () => {
      const [first, second, kept] = [await aTeam(PRODUCT, 1, [ADA]), await aTeam(OTHER_PRODUCT, 2, [ADA, GRACE]), await aTeam(THIRD_PRODUCT, 1, [ADA])];
      access.give(ADA, THIRD_PRODUCT, 'AGENT');
      expect(expectOk(await useCase.execute({ actor: SYSTEM, agentId: ADA })).removedFrom).toBe(2);
      expect(await membersOf(first)).toEqual([]);
      expect(await membersOf(second)).toEqual([GRACE]);
      expect(await membersOf(kept)).toEqual([ADA]);
    });

    it('keeps an agent that was reactivated before the event was processed', async () => {
      const team = await aTeam(PRODUCT, 1, [ADA]);
      access.give(ADA, PRODUCT, 'AGENT');
      expect(expectOk(await useCase.execute({ actor: SYSTEM, agentId: ADA })).removedFrom).toBe(0);
      expect(await membersOf(team)).toEqual([ADA]);
    });
  });

  // "Already gone" is the one removal outcome that means the goal is reached. Anything else the aggregate may say is a
  // fault the event must surface (so it is retried and, if it persists, alerted), never a silent skip.
  it('skips a team whose member list no longer holds the agent (the index was ahead of the document)', async () => {
    const team = await aTeam(PRODUCT, 1, [GRACE]);
    vi.spyOn(teams, 'findIdsByMember').mockResolvedValue([team.id]);
    expect(expectOk(await useCase.execute({ actor: SYSTEM, agentId: ADA, productId: PRODUCT })).removedFrom).toBe(0);
    expect(teams.outbox).toEqual([]);
  });

  it('hands back a removal failure that is not "already gone" instead of swallowing it', async () => {
    await aTeam(PRODUCT, 1, [ADA]);
    vi.spyOn(Team.prototype, 'removeMember').mockReturnValueOnce(Err(new InvalidTeamDataError('agentId')) as never);
    expectErr(await useCase.execute({ actor: SYSTEM, agentId: ADA, productId: PRODUCT }), InvalidTeamDataError);
  });

  it('hands a concurrency conflict back, so the event is retried instead of lost', async () => {
    await aTeam(PRODUCT, 1, [ADA]);
    vi.spyOn(teams, 'save').mockResolvedValue(Err(new ConcurrencyError('Team', 'x')));
    expectErr(await useCase.execute({ actor: SYSTEM, agentId: ADA, productId: PRODUCT }), ConcurrencyError);
  });
});
