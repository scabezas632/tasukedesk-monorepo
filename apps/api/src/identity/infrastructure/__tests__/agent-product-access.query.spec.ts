import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Agent } from '../../domain/agent.js';
import { AgentProductAccess } from '../agent-product-access.query.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER = '00000000-0000-7000-8000-0000000000bb';
const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

describe('AgentProductAccess (answers the products context: which role does this agent hold in this product?)', () => {
  let agents: InMemoryAgentRepository;
  let access: AgentProductAccess;
  beforeEach(() => {
    agents = new InMemoryAgentRepository();
    access = new AgentProductAccess(agents);
  });
  const anAgent = async (setup: (agent: Agent) => void = () => undefined): Promise<Agent> => {
    const agent = expectOk(Agent.register({ displayName: 'Ada', email: 'ada@example.test' }, ctx));
    setup(agent);
    expectOk(await agents.save(agent));
    return agent;
  };

  it.each(['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'] as const)('answers the %s role the agent holds in the product', async (role) => {
    const agent = await anAgent((a) => expectOk(a.grantProductRole(PRODUCT, role, ctx)));
    expect((await access.roleIn(agent.id, PRODUCT)).unwrap()).toBe(role);
  });

  it('finds the agent and the product whatever the letter case of their ids', async () => {
    const product = '00000000-0000-7000-8000-0000000000ab'; // letters, so that the upper case spelling differs
    const id = '00000000-0000-7000-8000-00000000a0cd';
    const agent = Agent.fromSnapshot({ id, version: 0, displayName: 'Ada', email: null, active: true, platformAdmin: false, identities: [], memberships: [{ productId: product, role: 'SUPERVISOR' }] });
    expectOk(await agents.save(agent));
    expect((await access.roleIn(id.toUpperCase(), product.toUpperCase())).unwrap()).toBe('SUPERVISOR');
  });

  it('answers None for a role in ANOTHER product, for an agent without roles and for an unknown agent', async () => {
    const elsewhere = await anAgent((a) => expectOk(a.grantProductRole(OTHER, 'PRODUCT_ADMIN', ctx)));
    expect((await access.roleIn(elsewhere.id, PRODUCT)).isNone()).toBe(true);
    expect((await access.roleIn((await anAgent()).id, PRODUCT)).isNone()).toBe(true);
    expect((await access.roleIn('00000000-0000-7000-8000-0000000000ee', PRODUCT)).isNone()).toBe(true);
  });

  it('answers None for an INACTIVE agent even if its role is still on record', async () => {
    const agent = await anAgent((a) => {
      expectOk(a.grantProductRole(PRODUCT, 'AGENT', ctx));
      expectOk(a.deactivate(ctx));
    });
    expect((await access.roleIn(agent.id, PRODUCT)).isNone()).toBe(true);
  });

  it('answers None, and never asks the store, for a value that is not an id (the Mongo repository would throw on it)', async () => {
    agents.findById = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
    expect((await access.roleIn('not-a-uuid', PRODUCT)).isNone()).toBe(true);
  });

  it('is a platform admin mark, not a role: a platform admin without a membership holds nothing in the product', async () => {
    const root = expectOk(Agent.register({ displayName: 'Root', platformAdmin: true }, ctx));
    expectOk(await agents.save(root));
    expect((await access.roleIn(root.id, PRODUCT)).isNone()).toBe(true);
  });
});
