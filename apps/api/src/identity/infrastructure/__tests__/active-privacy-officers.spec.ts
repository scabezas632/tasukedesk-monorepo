import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentReader } from '../../../../test/in-memory/in-memory-agent.reader.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Agent } from '../../domain/agent.js';
import { ActivePrivacyOfficers } from '../active-privacy-officers.js';

/** ADR-0191 §1, §2: who is reminded of a request that is about to be due. */
describe('ActivePrivacyOfficers', () => {
  it('are the active ones who hold the permission, never who administers the organization for doing so', async () => {
    const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const agents = new InMemoryAgentRepository();
    const add = async (change: (agent: Agent) => void): Promise<string> => {
      const agent = expectOk(Agent.register({ displayName: 'Somebody' }, ctx));
      change(agent);
      expectOk(await agents.save(agent));
      return agent.id;
    };
    const officer = await add((agent) => expectOk(agent.grantPrivacyOfficer(ctx)));
    await add((agent) => expectOk(agent.grantTenantAdmin(ctx)));
    await add((agent) => {
      expectOk(agent.grantPrivacyOfficer(ctx));
      expectOk(agent.deactivate(ctx));
    });
    expect(await new ActivePrivacyOfficers(new InMemoryAgentReader(agents)).officerIds()).toEqual([officer]);
  });
});
