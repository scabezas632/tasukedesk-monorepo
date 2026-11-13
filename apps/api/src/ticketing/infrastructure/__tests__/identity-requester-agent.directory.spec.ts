import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { Agent } from '../../../identity/domain/agent.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { IdentityRequesterAgentDirectory } from '../identity-requester-agent.directory.js';

const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };

describe('IdentityRequesterAgentDirectory (ADR-0110 §2: the opener of an internal request as its requester)', () => {
  const ctx = () => new DefaultDomainContextFactory(new FakeClock(new Date('2026-11-12T12:00:00.000Z')), new FakeIdGenerator()).create({ actor: admin });
  const stored = async (email?: string, active = true) => {
    const agents = new InMemoryAgentRepository();
    const agent = expectOk(Agent.register({ displayName: 'Ada Lovelace', ...(email === undefined ? {} : { email }) }, ctx()));
    if (!active) agent.deactivate(ctx());
    expectOk(await agents.save(agent));
    return { directory: new IdentityRequesterAgentDirectory(agents), agentId: agent.id };
  };

  it('answers the address the agent has and their name, however the id is spelled', async () => {
    const { directory, agentId } = await stored('Ada@Org.Example.com');
    expect((await directory.requesterOf(agentId.toUpperCase())).unwrap()).toEqual({ email: 'ada@org.example.com', displayName: 'Ada Lovelace' });
  });

  it.each([
    ['an agent without an address', undefined, true],
    ['an inactive agent', 'ada@org.example.com', false],
  ])('answers nothing for %s', async (_, email, active) => {
    const { directory, agentId } = await stored(email, active);
    expect((await directory.requesterOf(agentId)).isNone()).toBe(true);
  });

  it('answers nothing for an agent the organization does not have, nor for a value that is not an id', async () => {
    const { directory } = await stored('ada@org.example.com');
    expect((await directory.requesterOf('00000000-0000-7000-8000-0000000000fe')).isNone()).toBe(true);
    expect((await directory.requesterOf('ada')).isNone()).toBe(true);
  });
});
