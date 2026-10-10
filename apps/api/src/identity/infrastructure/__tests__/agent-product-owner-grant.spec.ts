import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { ProductOwnerUnavailableError } from '../../../products/domain/product.errors.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Agent } from '../../domain/agent.js';
import { AgentProductOwnerGrant } from '../agent-product-owner-grant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const system = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

describe('AgentProductOwnerGrant (ADR-0030: the creator of a product becomes its PRODUCT_ADMIN)', () => {
  let agents: InMemoryAgentRepository;
  let grant: AgentProductOwnerGrant;
  beforeEach(() => {
    agents = new InMemoryAgentRepository();
    grant = new AgentProductOwnerGrant(agents);
  });
  const anAgent = async (active = true): Promise<Agent> => {
    const agent = expectOk(Agent.register({ displayName: 'Root', tenantAdmin: true }, system));
    if (!active) expectOk(agent.deactivate(system));
    expectOk(await agents.save(agent));
    agents.outbox.length = 0;
    return agent;
  };

  it('grants PRODUCT_ADMIN of the new product to the creator, recorded as their own audited role grant', async () => {
    const agent = await anAgent();
    const ctx = contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: agent.id, tenantAdmin: true, memberships: [], teamIds: [] } });
    expectOk(await grant.grantProductAdmin(agent.id, PRODUCT, ctx));
    expect((await agents.findById(agent.id)).unwrap().toSnapshot().memberships).toEqual([{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }]);
    expect(agents.outbox.map((e) => [e.type, e.payload, e.actor])).toEqual([
      ['identity.product-role-granted', { agentId: agent.id, productId: PRODUCT, role: 'PRODUCT_ADMIN' }, { type: 'AGENT', id: agent.id }],
    ]);
  });

  it.each([
    ['a deactivated agent', async () => (await anAgent(false)).id],
    ['an agent that does not exist', () => Promise.resolve('00000000-0000-7000-8000-0000000000ee')],
  ])('refuses %s with ProductOwnerUnavailableError, granting nothing', async (_, idOf) => {
    expectErr(await grant.grantProductAdmin(await idOf(), PRODUCT, system), ProductOwnerUnavailableError);
    expect(agents.outbox).toEqual([]);
  });
});
