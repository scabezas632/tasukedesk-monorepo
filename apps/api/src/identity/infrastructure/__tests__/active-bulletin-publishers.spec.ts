import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentReader } from '../../../../test/in-memory/in-memory-agent.reader.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Agent } from '../../domain/agent.js';
import { ActiveBulletinPublishers } from '../active-bulletin-publishers.js';

/** ADR-0173 §2, §9: who is reminded of a maintenance when who published it no longer can. */
describe('ActiveBulletinPublishers', () => {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const world = () => {
    const agents = new InMemoryAgentRepository();
    const add = async (change: (agent: Agent) => void): Promise<string> => {
      const agent = expectOk(Agent.register({ displayName: 'Somebody' }, ctx));
      change(agent);
      expectOk(await agents.save(agent));
      return agent.id;
    };
    return { add, publishers: new ActiveBulletinPublishers(new InMemoryAgentReader(agents)) };
  };

  it('are the active ones who are Publicador or administer the organization', async () => {
    const { add, publishers } = world();
    const grace = await add((agent) => expectOk(agent.grantBulletinPublisher(ctx)));
    const root = await add((agent) => expectOk(agent.grantTenantAdmin(ctx)));
    await add((agent) => expectOk(agent.grantProductRole('00000000-0000-7000-8000-0000000000aa', 'PRODUCT_ADMIN', ctx)));
    await add((agent) => {
      expectOk(agent.grantBulletinPublisher(ctx));
      expectOk(agent.deactivate(ctx));
    });
    expect([...(await publishers.publisherIds())].sort()).toEqual([grace, root].sort());
  });

  it('are all of them, past the first page too', async () => {
    const { add, publishers } = world();
    for (let i = 0; i < 101; i += 1) await add((agent) => expectOk(agent.grantBulletinPublisher(ctx)));
    expect(new Set(await publishers.publisherIds()).size).toBe(101);
  });
});
