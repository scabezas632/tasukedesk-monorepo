import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ActorRefAssembler } from '../../application/actor-ref.assembler.js';
import { Agent } from '../../domain/agent.js';
import { RepositoryAgentActors } from '../repository-agent-actors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

describe('RepositoryAgentActors (the agent a scheduler task acts as, ADR-0076 §2)', () => {
  let agents: InMemoryAgentRepository;
  let actors: RepositoryAgentActors;
  let teams: string[];

  beforeEach(() => {
    agents = new InMemoryAgentRepository();
    teams = [TEAM];
    actors = new RepositoryAgentActors(agents, new ActorRefAssembler({ teamIdsOf: () => Promise.resolve(teams) }));
  });

  const stored = async (active = true): Promise<Agent> => {
    const agent = expectOk(Agent.register({ displayName: 'Ada Lovelace', email: 'ada@example.test', tenantAdmin: false }, ctx));
    expectOk(agent.grantProductRole(PRODUCT, 'AGENT', ctx));
    if (!active) expectOk(agent.deactivate(ctx));
    expectOk(await agents.save(agent));
    return agent;
  };

  it('builds the actor of an active agent with the teams it belongs to now, whatever the spelling of its id', async () => {
    const agent = await stored();
    teams = [TEAM, '00000000-0000-7000-8000-0000000000b2'];
    const actor = (await actors.actorOf(TEST_TENANT_ID, agent.id.toUpperCase())).unwrap();
    expect(actor).toEqual({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: agent.id, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM, '00000000-0000-7000-8000-0000000000b2'] });
  });

  it('is never the privacy officer, whatever the agent is: what runs later or outside the panel reads no data that are frozen (ADR-0191 §5)', async () => {
    const agent = (await agents.findById((await stored()).id)).unwrap();
    expectOk(agent.grantPrivacyOfficer(ctx));
    expectOk(await agents.save(agent));
    expect((await actors.actorOf(TEST_TENANT_ID, agent.id)).unwrap()).not.toHaveProperty('privacyOfficer');
  });

  it.each([
    ['a deactivated agent', 'deactivated'],
    ['an unknown agent', 'unknown'],
    ['a value that is not an id', 'not-an-id'],
  ])('answers None for %s', async (_, kind) => {
    const agent = await stored(kind !== 'deactivated');
    const id = kind === 'unknown' ? '00000000-0000-7000-8000-0000000000ff' : kind === 'not-an-id' ? 'ada' : agent.id;
    expect((await actors.actorOf(TEST_TENANT_ID, id)).isNone()).toBe(true);
  });
});
