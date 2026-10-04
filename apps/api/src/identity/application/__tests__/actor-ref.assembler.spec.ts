import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Agent } from '../../domain/agent.js';
import { ActorRefAssembler } from '../actor-ref.assembler.js';
import type { TeamMembershipReader } from '../ports/team-membership.reader.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', reason: 'test' } });

function anAgent(platformAdmin = false): Agent {
  const agent = expectOk(Agent.register({ displayName: 'Ada Lovelace', email: 'ada@example.test', platformAdmin }, ctx));
  expectOk(agent.linkIdentity({ provider: 'google', subject: 'subject-123' }, ctx));
  expectOk(agent.grantProductRole(PRODUCT, 'SUPERVISOR', ctx));
  return agent;
}

class FixedTeams implements TeamMembershipReader {
  readonly asked: string[] = [];
  constructor(private readonly ids: readonly string[]) {}
  teamIdsOf(agentId: string): Promise<readonly string[]> {
    this.asked.push(agentId);
    return Promise.resolve(this.ids);
  }
}

describe('ActorRefAssembler', () => {
  it('builds the AGENT actor from the agent and its team ids', async () => {
    const agent = anAgent(true);
    const teams = new FixedTeams(['team-1', 'team-2']);
    const actor = (await new ActorRefAssembler(teams).forAgent(agent)).unwrap();
    expect(actor).toEqual({
      type: 'AGENT',
      agentId: agent.id,
      platformAdmin: true,
      memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }],
      teamIds: ['team-1', 'team-2'],
    });
    expect(teams.asked).toEqual([agent.id]);
  });

  it('carries ids and roles only: no name, e-mail or subject (golden rule 7)', async () => {
    const actor = (await new ActorRefAssembler(new FixedTeams([])).forAgent(anAgent())).unwrap();
    const text = JSON.stringify(actor);
    expect(text).not.toMatch(/Ada|example\.test|subject-123/);
  });

  it('answers None for an inactive agent and does not even ask for its teams', async () => {
    const agent = anAgent(true);
    expectOk(agent.deactivate(ctx));
    const teams = new FixedTeams(['team-1']);
    expect((await new ActorRefAssembler(teams).forAgent(agent)).isNone()).toBe(true);
    expect(teams.asked).toEqual([]);
  });

  it('assembles from the access the identity query returns, with the same rules', async () => {
    const assembler = new ActorRefAssembler(new FixedTeams(['team-1']));
    const access = { agentId: 'agent-1', platformAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' as const }] };
    expect((await assembler.forActiveAccess(access)).unwrap()).toEqual({ type: 'AGENT', ...access, teamIds: ['team-1'] });
  });
});
